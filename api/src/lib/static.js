import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon'
};

// Missing files with these paths are real 404s; every other unknown route (e.g. /u/<login>/<year>) renders the app shell.
const ASSET_RE = /^\/assets\/|\.(?:css|js|json|png|jpg|gif|txt|svg|ico)$/;

const text = (status, body, headers = {}) => ({ status, body, headers: { 'Content-Type': 'text/plain; charset=utf-8', ...headers } });

export function createStaticHandler(root) {
  const base = path.resolve(root);

  return async function serveStatic(method, pathname) {
    if (method !== 'GET' && method !== 'HEAD') return text(405, 'Method not allowed', { Allow: 'GET, HEAD' });
    let file;
    try {
      file = path.join(base, decodeURIComponent(pathname));
    } catch {
      return text(400, 'Bad request');
    }
    if (file !== base && !file.startsWith(base + path.sep)) return text(403, 'Forbidden');
    if (!(await stat(file).then(s => s.isFile(), () => false))) {
      if (ASSET_RE.test(pathname)) return text(404, 'Not found');
      file = path.join(base, 'index.html');
    }
    return {
      // The app shell (/, /u/<login>/<year>, …), whose metadata the server fills in per page.
      shell: file === path.join(base, 'index.html'),
      status: 200,
      headers: {
        'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': pathname.startsWith('/assets/demo/') ? 'public, max-age=3600' : 'no-cache'
      },
      body: await readFile(file)
    };
  };
}
