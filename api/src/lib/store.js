import { mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

const CONTAINER = 'snapshots';
const TABLE = 'ratelimits';
const blobName = (login, year) => `${login.toLowerCase()}/${year}.json`;
// Link-preview images sit next to the snapshots, so removing a city removes them too.
const imageName = (login, year) => `${login.toLowerCase()}/${year}.jpg`;
// Only "<login>/<year>.json" is a city; the opt-out marker and preview images share the prefix.
const CITY_RE = /^([^/]+)\/(\d{4})\.json$/;

// What the scoreboard needs from a city. Azure keeps it as blob metadata, so listing never downloads snapshots.
const cityEntry = (key, year, data) => ({
  login: String(data?.user?.login || key),
  year: Number(year),
  commits: Number(data?.counts?.commits) || 0,
  total: Number(data?.total) || 0,
  avatar: typeof data?.user?.avatar_url === 'string' ? data.user.avatar_url : null
});
const toMetadata = entry => ({ login: entry.login, commits: String(entry.commits), total: String(entry.total), ...(entry.avatar ? { avatar: entry.avatar } : {}) });

// Azure Storage: snapshots as blobs, rate-limit counters as table entities.
class AzureStore {
  constructor(connectionString) {
    this.connectionString = connectionString;
    this.ready = null;
  }

  async init() {
    this.ready ??= (async () => {
      const [{ BlobServiceClient }, { TableClient }] = await Promise.all([import('@azure/storage-blob'), import('@azure/data-tables')]);
      this.container = BlobServiceClient.fromConnectionString(this.connectionString).getContainerClient(CONTAINER);
      this.table = TableClient.fromConnectionString(this.connectionString, TABLE);
      await this.container.createIfNotExists();
      await this.table.createTable().catch(e => { if (e.statusCode !== 409) throw e; });
    })();
    return this.ready;
  }

  async getSnapshot(login, year) {
    await this.init();
    try {
      const buf = await this.container.getBlockBlobClient(blobName(login, year)).downloadToBuffer();
      return JSON.parse(buf.toString('utf8'));
    } catch (e) {
      if (e.statusCode === 404) return null;
      throw e;
    }
  }

  async putSnapshot(login, year, data) {
    await this.init();
    const body = JSON.stringify(data);
    await this.container.getBlockBlobClient(blobName(login, year)).upload(body, Buffer.byteLength(body), {
      blobHTTPHeaders: { blobContentType: 'application/json' },
      ...(/^\d{4}$/.test(String(year)) ? { metadata: toMetadata(cityEntry(login, year, data)) } : {})
    });
  }

  async listCities() {
    await this.init();
    const out = [];
    for await (const blob of this.container.listBlobsFlat({ includeMetadata: true })) {
      const m = blob.name.match(CITY_RE);
      if (!m) continue;
      const meta = blob.metadata || {};
      if (meta.commits !== undefined) {
        out.push({ login: meta.login || m[1], year: Number(m[2]), commits: Number(meta.commits) || 0, total: Number(meta.total) || 0, avatar: meta.avatar || null });
        continue;
      }
      // Cities stored before the metadata existed: read once, then tag them so the next listing is cheap.
      const blobClient = this.container.getBlockBlobClient(blob.name);
      try {
        const entry = cityEntry(m[1], m[2], JSON.parse((await blobClient.downloadToBuffer()).toString('utf8')));
        out.push(entry);
        await blobClient.setMetadata(toMetadata(entry)).catch(() => {});
      } catch (e) {
        if (e.statusCode !== 404) throw e;
      }
    }
    return out;
  }

  async deleteSnapshot(login, year) {
    await this.init();
    await this.container.deleteBlob(blobName(login, year)).catch(e => { if (e.statusCode !== 404) throw e; });
  }

  async putImage(login, year, buffer) {
    await this.init();
    await this.container.getBlockBlobClient(imageName(login, year)).upload(buffer, buffer.length, {
      blobHTTPHeaders: { blobContentType: 'image/jpeg' }
    });
  }

  async getImage(login, year) {
    await this.init();
    try {
      return await this.container.getBlockBlobClient(imageName(login, year)).downloadToBuffer();
    } catch (e) {
      if (e.statusCode === 404) return null;
      throw e;
    }
  }

  async hasImage(login, year) {
    await this.init();
    return this.container.getBlockBlobClient(imageName(login, year)).exists();
  }

  async deleteSnapshots(login, { keep = [] } = {}) {
    await this.init();
    const kept = new Set(keep.map(key => blobName(login, key)));
    let n = 0;
    for await (const blob of this.container.listBlobsFlat({ prefix: `${login.toLowerCase()}/` })) {
      if (kept.has(blob.name)) continue;
      await this.container.deleteBlob(blob.name);
      n++;
    }
    return n;
  }

  async increment(key, window) {
    await this.init();
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const entity = await this.table.getEntity(window, key);
        await this.table.updateEntity({ partitionKey: window, rowKey: key, count: entity.count + 1 }, 'Merge', { etag: entity.etag });
        return entity.count + 1;
      } catch (e) {
        if (e.statusCode === 404) {
          try {
            await this.table.createEntity({ partitionKey: window, rowKey: key, count: 1 });
            return 1;
          } catch (e2) { if (e2.statusCode !== 409) throw e2; }
        } else if (e.statusCode !== 412) throw e;
      }
    }
    return Number.MAX_SAFE_INTEGER;
  }
}

// Local development: snapshots on disk, counters in memory.
class LocalStore {
  constructor(dir) {
    this.dir = path.resolve(dir);
    this.counters = new Map();
  }

  file(login, year) { return path.join(this.dir, blobName(login, year)); }

  async getSnapshot(login, year) {
    try { return JSON.parse(await readFile(this.file(login, year), 'utf8')); } catch { return null; }
  }

  async putSnapshot(login, year, data) {
    const f = this.file(login, year);
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, JSON.stringify(data));
  }

  async deleteSnapshot(login, year) {
    await rm(this.file(login, year), { force: true });
  }

  async listCities() {
    const out = [];
    for (const dir of await readdir(this.dir).catch(() => [])) {
      for (const file of await readdir(path.join(this.dir, dir)).catch(() => [])) {
        const m = `${dir}/${file}`.match(CITY_RE);
        if (!m) continue;
        try { out.push(cityEntry(m[1], m[2], JSON.parse(await readFile(path.join(this.dir, dir, file), 'utf8')))); } catch { /* unreadable or removed meanwhile */ }
      }
    }
    return out;
  }

  async putImage(login, year, buffer) {
    const f = path.join(this.dir, imageName(login, year));
    await mkdir(path.dirname(f), { recursive: true });
    await writeFile(f, buffer);
  }

  async getImage(login, year) {
    try { return await readFile(path.join(this.dir, imageName(login, year))); } catch { return null; }
  }

  async hasImage(login, year) {
    return (await this.getImage(login, year)) !== null;
  }

  async deleteSnapshots(login, { keep = [] } = {}) {
    const dir = path.join(this.dir, login.toLowerCase());
    const kept = new Set(keep.map(key => `${key}.json`));
    const files = (await readdir(dir).catch(() => [])).filter(file => !kept.has(file));
    await Promise.all(files.map(file => rm(path.join(dir, file), { recursive: true, force: true })));
    return files.length;
  }

  async increment(key, window) {
    const k = `${window}:${key}`;
    const n = (this.counters.get(k) || 0) + 1;
    this.counters.set(k, n);
    return n;
  }
}

export class MemoryStore extends LocalStore {
  constructor() { super('.'); this.snapshots = new Map(); }
  async getSnapshot(login, year) { return structuredClone(this.snapshots.get(blobName(login, year)) ?? null); }
  async putSnapshot(login, year, data) { this.snapshots.set(blobName(login, year), structuredClone(data)); }
  async deleteSnapshot(login, year) { this.snapshots.delete(blobName(login, year)); }
  async listCities() {
    return [...this.snapshots].flatMap(([k, v]) => { const m = k.match(CITY_RE); return m ? [cityEntry(m[1], m[2], v)] : []; });
  }
  async putImage(login, year, buffer) { this.snapshots.set(imageName(login, year), Buffer.from(buffer)); }
  async getImage(login, year) { return this.snapshots.get(imageName(login, year)) ?? null; }
  async hasImage(login, year) { return this.snapshots.has(imageName(login, year)); }
  async deleteSnapshots(login, { keep = [] } = {}) {
    const kept = new Set(keep.map(key => blobName(login, key)));
    let n = 0;
    for (const k of [...this.snapshots.keys()]) if (k.startsWith(`${login.toLowerCase()}/`) && !kept.has(k)) { this.snapshots.delete(k); n++; }
    return n;
  }
}

export function createStore(cfg) {
  return cfg.storageConnectionString ? new AzureStore(cfg.storageConnectionString) : new LocalStore(cfg.localDataDir);
}
