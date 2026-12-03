// Serves the static site and routes /api/* to the handlers. Runs on Azure App Service (`npm start`) and locally (`npm run dev`).
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRewind } from './src/handlers/rewind.js';
import { authLogin, authCallback } from './src/handlers/auth.js';
import { getClientConfig } from './src/handlers/config.js';
import { securityHeaders } from './src/lib/security-headers.js';
import { createStaticHandler } from './src/lib/static.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// The deployment package ships the site in ./public; in the repository it lives in ../app.
const siteDir = existsSync(path.join(here, 'public')) ? path.join(here, 'public') : path.join(here, '../app');
const serveStatic = createStaticHandler(siteDir);
const port = Number(process.env.PORT) || 4280;

const routes = [
  [/^\/api\/rewind\/([^/]+)\/([^/]+)$/, getRewind, ['login', 'year']],
  [/^\/api\/auth\/login$/, authLogin, []],
  [/^\/api\/auth\/callback$/, authCallback, []],
  [/^\/api\/config$/, getClientConfig, []]
];

const ctx = { log: console.log, warn: console.warn, error: console.error };

async function handleApi(req, url) {
  if (req.method !== 'GET') return { status: 405, headers: { Allow: 'GET' }, body: '' };
  for (const [re, handler, names] of routes) {
    const m = url.pathname.match(re);
    if (!m) continue;
    const params = Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
    // Behind App Service the front end already supplies the client address; only fill it in for direct (local) connections.
    if (!headers.has('x-forwarded-for')) headers.set('x-forwarded-for', req.socket.remoteAddress || '127.0.0.1');
    const result = await handler({ method: req.method, url: url.href, headers, query: url.searchParams, params }, ctx);
    const outHeaders = { ...result.headers };
    let body = result.body ?? '';
    if (result.jsonBody !== undefined) {
      body = JSON.stringify(result.jsonBody);
      outHeaders['Content-Type'] = 'application/json';
    }
    return { status: result.status || 200, headers: outHeaders, body };
  }
  return { status: 404, headers: { 'Content-Type': 'application/json' }, body: '{"error":"not-found"}' };
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    const { status, headers, body } = url.pathname.startsWith('/api/') ? await handleApi(req, url) : await serveStatic(req.method, url.pathname);
    res.writeHead(status, { ...securityHeaders, ...headers }).end(req.method === 'HEAD' ? undefined : body);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.writeHead(500, securityHeaders);
    res.end('Internal error');
  }
}).listen(port, () => console.log(`Commit City running at http://localhost:${port}`));
