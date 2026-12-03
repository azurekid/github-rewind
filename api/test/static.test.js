import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createStaticHandler } from '../src/lib/static.js';
import { clientIp } from '../src/lib/http.js';

async function site() {
  const root = await mkdtemp(path.join(tmpdir(), 'rewind-site-'));
  await mkdir(path.join(root, 'assets', 'demo'), { recursive: true });
  await writeFile(path.join(root, 'index.html'), '<h1>shell</h1>');
  await writeFile(path.join(root, 'assets', 'city.js'), 'export {}');
  await writeFile(path.join(root, 'assets', 'demo', 'a.json'), '{}');
  return createStaticHandler(root);
}

test('serves files with content type and cache rules', async () => {
  const serve = await site();
  const js = await serve('GET', '/assets/city.js');
  assert.equal(js.status, 200);
  assert.match(js.headers['Content-Type'], /^text\/javascript/);
  assert.equal(js.headers['Cache-Control'], 'no-cache');
  assert.equal((await serve('GET', '/assets/demo/a.json')).headers['Cache-Control'], 'public, max-age=3600');
});

test('unknown routes render the app shell but missing assets are 404', async () => {
  const serve = await site();
  const shell = await serve('GET', '/u/azurekid/2026');
  assert.equal(shell.status, 200);
  assert.equal(shell.body.toString(), '<h1>shell</h1>');
  assert.equal((await serve('GET', '/assets/missing.js')).status, 404);
  assert.equal((await serve('GET', '/nope.png')).status, 404);
});

test('rejects path traversal and non-read methods', async () => {
  const serve = await site();
  assert.equal((await serve('GET', '/..%2F..%2Fetc/passwd')).status, 403);
  assert.equal((await serve('GET', '/%E0%A4%A')).status, 400);
  assert.equal((await serve('POST', '/')).status, 405);
});

test('clientIp uses the last forwarded hop, so a spoofed first entry is ignored', () => {
  const ip = value => clientIp({ headers: new Headers({ 'x-forwarded-for': value }) });
  assert.equal(ip('6.6.6.6, 203.0.113.9:51234'), '203.0.113.9');
  assert.equal(ip('[2001:db8::1]:443'), '2001:db8::1');
  assert.equal(ip('2001:db8::1'), '2001:db8::1');
  assert.equal(clientIp({ headers: new Headers() }), 'unknown');
});
