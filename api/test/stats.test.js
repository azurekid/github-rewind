import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MemoryStore, createStore } from '../src/lib/store.js';
import { getStats, SCOREBOARD_SIZE } from '../src/handlers/stats.js';
import { OPT_OUT_KEY } from '../src/handlers/rewind.js';

const city = (login, commits, total = commits * 2) => ({ user: { login, avatar_url: `https://avatars.githubusercontent.com/u/1?v=4` }, counts: { commits }, total });

async function seed(store) {
  await store.putSnapshot('Alice', 2025, city('Alice', 900));
  await store.putSnapshot('alice', 2026, city('Alice', 300));
  await store.putSnapshot('bob', 2026, city('bob', 1200));
  await store.putSnapshot('carol', 2026, city('carol', 50));
  // Not cities: an opt-out marker and a preview image.
  await store.putSnapshot('dave', OPT_OUT_KEY, { optedOutAt: '2026-01-01T00:00:00Z' });
  await store.putImage('bob', 2026, Buffer.from('jpg'));
}

const deps = (store, at = 0) => ({ store, now: () => new Date(at) });

test('counts every city and ranks each builder once by their best year of commits', async () => {
  const store = new MemoryStore();
  await seed(store);
  const res = await getStats({}, {}, deps(store));
  assert.equal(res.status, 200);
  assert.equal(res.jsonBody.cities, 4);
  assert.equal(res.jsonBody.players, 3);
  assert.deepEqual(res.jsonBody.scoreboard.map(p => [p.login, p.year, p.commits]), [['bob', 2026, 1200], ['Alice', 2025, 900], ['carol', 2026, 50]]);
});

test('the scoreboard is capped and cached briefly', async () => {
  const store = new MemoryStore();
  for (let i = 0; i < SCOREBOARD_SIZE + 3; i++) await store.putSnapshot(`user${i}`, 2026, city(`user${i}`, i));
  assert.equal((await getStats({}, {}, deps(store))).jsonBody.scoreboard.length, SCOREBOARD_SIZE);
  await store.putSnapshot('late', 2026, city('late', 5000));
  assert.equal((await getStats({}, {}, deps(store, 1000))).jsonBody.cities, SCOREBOARD_SIZE + 3);
  const fresh = (await getStats({}, {}, deps(store, 61_000))).jsonBody;
  assert.equal(fresh.cities, SCOREBOARD_SIZE + 4);
  assert.equal(fresh.scoreboard[0].login, 'late');
});

test('the local disk store lists cities the same way', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'rewind-stats-'));
  try {
    const store = createStore({ localDataDir: dir });
    await seed(store);
    const { cities, scoreboard } = (await getStats({}, {}, deps(store))).jsonBody;
    assert.equal(cities, 4);
    assert.equal(scoreboard[0].login, 'bob');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
