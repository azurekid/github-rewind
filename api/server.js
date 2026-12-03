// Serves the static site and routes /api/* to the handlers. Runs on Azure App Service (`npm start`) and locally (`npm run dev`).
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getRewind } from './src/handlers/rewind.js';
import { authLogin, authCallback } from './src/handlers/auth.js';
import { getClientConfig } from './src/handlers/config.js';
import { putCard, getCardImage, MAX_CARD_BYTES } from './src/handlers/card.js';
import { getStats } from './src/handlers/stats.js';
import { renderShell } from './src/handlers/page.js';
import { securityHeaders } from './src/lib/security-headers.js';
import { createStaticHandler } from './src/lib/static.js';

const here = path.dirname(fileURLToPath(import.meta.url));
// The deployment package ships the site in ./public; in the repository it lives in ../app.
const siteDir = existsSync(path.join(here, 'public')) ? path.join(here, 'public') : path.join(here, '../app');
const serveStatic = createStaticHandler(siteDir);
const port = Number(process.env.PORT) || 4280;

// [path, method, handler, param names, max request body bytes]
const routes = [
  [/^\/api\/rewind\/([^/]+)\/([^/]+)$/, 'GET', getRewind, ['login', 'year']],
  [/^\/api\/auth\/login$/, 'GET', authLogin, []],
  [/^\/api\/auth\/callback$/, 'GET', authCallback, []],
  [/^\/api\/config$/, 'GET', getClientConfig, []],
  [/^\/api\/stats$/, 'GET', getStats, []],
  [/^\/api\/card\/([^/]+)\/([^/]+)$/, 'PUT', putCard, ['login', 'year'], MAX_CARD_BYTES],
  [/^\/og\/([^/]+)\/(\d{4})\.jpg$/, 'GET', getCardImage, ['login', 'year']]
];

const ctx = { log: console.log, warn: console.warn, error: console.error };

function requestHeaders(req) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  // Behind App Service the front end already supplies the client address; only fill it in for direct (local) connections.
  if (!headers.has('x-forwarded-for')) headers.set('x-forwarded-for', req.socket.remoteAddress || '127.0.0.1');
  return headers;
}

// Reads at most `limit` bytes; returns null when the body is larger.
async function readBody(req, limit) {
  if (Number(req.headers['content-length']) > limit) return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const jsonError = (status, error, extra = {}) => ({ status, headers: { 'Content-Type': 'application/json', ...extra }, body: JSON.stringify({ error }) });

async function handleRoute(req, url) {
  for (const [re, method, handler, names, maxBody = 0] of routes) {
    const m = url.pathname.match(re);
    if (!m) continue;
    const head = req.method === 'HEAD' && method === 'GET' && !url.pathname.startsWith('/api/');
    if (req.method !== method && !head) return jsonError(405, 'method', { Allow: method });
    let params;
    try {
      params = Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])]));
    } catch {
      return jsonError(400, 'bad-request');
    }
    const body = maxBody ? await readBody(req, maxBody) : undefined;
    if (body === null) return jsonError(413, 'size');
    const result = await handler({ method: req.method, url: url.href, headers: requestHeaders(req), query: url.searchParams, params, body }, ctx);
    const outHeaders = { ...result.headers };
    let out = result.body ?? '';
    if (result.jsonBody !== undefined) {
      out = JSON.stringify(result.jsonBody);
      outHeaders['Content-Type'] = 'application/json';
    }
    return { status: result.status || 200, headers: outHeaders, body: out };
  }
  return null;
}

async function handleStatic(req, url) {
  const result = await serveStatic(req.method, url.pathname);
  if (!result.shell) return result;
  const html = await renderShell(result.body.toString('utf8'), { url: url.href, headers: requestHeaders(req) }, ctx);
  return { ...result, body: html };
}

createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://localhost:${port}`);
    const routed = await handleRoute(req, url);
    const { status, headers, body } = routed
      ?? (url.pathname.startsWith('/api/') ? jsonError(404, 'not-found') : await handleStatic(req, url));
    res.writeHead(status, { ...securityHeaders, ...headers }).end(req.method === 'HEAD' ? undefined : body);
  } catch (error) {
    console.error(error);
    if (!res.headersSent) res.writeHead(500, securityHeaders);
    res.end('Internal error');
  }
}).listen(port, () => console.log(`Commit City running at http://localhost:${port}`));
