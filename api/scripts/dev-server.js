// Local stand-in for Azure Static Web Apps: serves ../app with SWA-style rewrites and routes /api/* to the handlers.
// Usage: npm run dev  (reads api/.env if present)
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRewind } from '../src/handlers/rewind.js';
import { authLogin, authCallback } from '../src/handlers/auth.js';
import { getClientConfig } from '../src/handlers/config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../app');
const port = Number(process.env.PORT) || 4280;
const swaConfig = JSON.parse(await readFile(path.join(root, 'staticwebapp.config.json'), 'utf8'));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

const routes = [
  [/^\/api\/rewind\/([^/]+)\/([^/]+)$/, getRewind, ['login', 'year']],
  [/^\/api\/auth\/login$/, authLogin, []],
  [/^\/api\/auth\/callback$/, authCallback, []],
  [/^\/api\/config$/, getClientConfig, []]
];

const ctx = { log: console.log, warn: console.warn, error: console.error };

async function handleApi(req, res, url) {
  for (const [re, handler, names] of routes) {
    const m = url.pathname.match(re);
    if (!m) continue;
    const params = Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
    headers.set('x-forwarded-for', req.socket.remoteAddress || '127.0.0.1');
    const result = await handler({ method: req.method, url: url.href, headers, query: url.searchParams, params }, ctx);
    const outHeaders = { ...result.headers };
    let body = result.body ?? '';
    if (result.jsonBody !== undefined) {
      body = JSON.stringify(result.jsonBody);
      outHeaders['Content-Type'] = 'application/json';
    }
    res.writeHead(result.status || 200, outHeaders).end(body);
    return;
  }
  res.writeHead(404, { 'Content-Type': 'application/json' }).end('{"error":"not-found"}');
}

async function handleStatic(res, url) {
  let file = path.join(root, decodeURIComponent(url.pathname));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  const isFile = await stat(file).then(s => s.isFile()).catch(() => false);
  if (!isFile) {
    // SWA navigationFallback: unknown routes (e.g. /u/<login>/<year>) render the app shell.
    if (url.pathname.startsWith('/assets/')) return res.writeHead(404).end('Not found');
    file = path.join(root, 'index.html');
  }
  res.writeHead(200, { ...swaConfig.globalHeaders, 'Cache-Control': 'no-cache', 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(await readFile(file));
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${port}`);
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else await handleStatic(res, url);
  } catch (error) {
    console.error(error);
    res.writeHead(500).end('Internal error');
  }
}).listen(port, () => console.log(`Commit City running at http://localhost:${port}`));
