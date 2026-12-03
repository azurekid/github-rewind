import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getConfig } from '../src/lib/config.js';
import { MemoryStore } from '../src/lib/store.js';
import { ownerToken, OWNER_COOKIE, OWNER_MAX_AGE_MS } from '../src/lib/oauth.js';
import { putCard, getCardImage, MAX_CARD_BYTES } from '../src/handlers/card.js';
import { renderShell } from '../src/handlers/page.js';
import { metaTags, injectMeta } from '../src/lib/meta.js';
import { OPT_OUT_KEY } from '../src/handlers/rewind.js';

const NOW = new Date('2026-06-01T12:00:00Z');
const SECRET = 'test-secret';
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100)]);
const SHELL = '<head><!-- meta:start --><title>x</title><!-- meta:end --></head>';

function makeDeps() {
  return {
    cfg: getConfig({ SESSION_SECRET: SECRET, PUBLIC_BASE_URL: 'https://rewind.example' }),
    store: new MemoryStore(),
    now: () => NOW
  };
}

const upload = (deps, { login = 'octocat', year = '2026', cookie, body = JPEG } = {}) => putCard({
  params: { login, year },
  headers: new Headers(cookie ? { cookie } : {}),
  body
}, {}, deps);

const ownerCookie = (login, t = NOW.getTime()) => `${OWNER_COOKIE}=${ownerToken(login, SECRET, t)}`;
const page = (deps, path) => renderShell(SHELL, { url: `https://rewind.example${path}`, headers: new Headers() }, {}, deps);

test('only the signed-in owner can upload a city preview', async () => {
  const deps = makeDeps();
  await deps.store.putSnapshot('octocat', 2026, { user: { login: 'octocat' } });
  assert.equal((await upload(deps)).status, 403);
  assert.equal((await upload(deps, { cookie: ownerCookie('someone-else') })).status, 403);
  assert.equal((await upload(deps, { cookie: ownerCookie('octocat', NOW.getTime() - OWNER_MAX_AGE_MS - 1) })).status, 403);
  assert.equal((await upload(deps, { cookie: `${OWNER_COOKIE}=forged.token` })).status, 403);
  assert.equal((await upload(deps, { cookie: ownerCookie('OctoCat') })).status, 200);
  assert.deepEqual(await deps.store.getImage('octocat', 2026), JPEG);
});

test('preview uploads must be a small JPEG for a city that exists and was not removed', async () => {
  const deps = makeDeps();
  const cookie = ownerCookie('octocat');
  assert.equal((await upload(deps, { cookie })).status, 404);
  await deps.store.putSnapshot('octocat', 2026, { user: { login: 'octocat' } });
  assert.equal((await upload(deps, { cookie, body: Buffer.from('<svg/>') })).status, 415);
  assert.equal((await upload(deps, { cookie, body: Buffer.concat([JPEG, Buffer.alloc(MAX_CARD_BYTES)]) })).status, 413);
  await deps.store.putSnapshot('octocat', OPT_OUT_KEY, { optedOutAt: NOW.toISOString() });
  assert.equal((await upload(deps, { cookie })).status, 410);
  assert.equal(await deps.store.getImage('octocat', 2026), null);
});

test('removing a city removes its preview image', async () => {
  const deps = makeDeps();
  await deps.store.putImage('octocat', 2026, JPEG);
  await deps.store.deleteSnapshots('octocat', { keep: [OPT_OUT_KEY] });
  assert.equal(await deps.store.hasImage('octocat', 2026), false);
  const res = await getCardImage({ params: { login: 'octocat', year: '2026' } }, {}, deps);
  assert.equal(res.status, 302);
  assert.equal(res.headers.Location, '/assets/og.jpg');
});

test('city pages get their own title, description and preview image', async () => {
  const deps = makeDeps();
  await deps.store.putSnapshot('octocat', 2025, { user: { login: 'OctoCat' }, total: 1234, activeDays: 200, streak: { longest: 9 }, partialYear: false, generatedAt: '2026-01-02T00:00:00Z' });
  let html = await page(deps, '/u/octocat/2025');
  assert.match(html, /<title>@OctoCat’s Commit City 2025 · Git Rewind<\/title>/);
  assert.match(html, /1,234 contributions, 200 active days and a 9-day streak\./);
  assert.match(html, /<link rel="canonical" href="https:\/\/rewind\.example\/u\/octocat\/2025">/);
  assert.match(html, /og:image" content="https:\/\/rewind\.example\/assets\/og\.jpg"/);
  await deps.store.putImage('octocat', 2025, JPEG);
  html = await page(deps, '/u/octocat/2025');
  assert.match(html, /og:image" content="https:\/\/rewind\.example\/og\/octocat\/2025\.jpg\?v=\d+"/);
  assert.match(html, /twitter:card" content="summary_large_image"/);
});

test('removed cities and other pages fall back to the site defaults', async () => {
  const deps = makeDeps();
  await deps.store.putSnapshot('gone', OPT_OUT_KEY, { optedOutAt: NOW.toISOString() });
  const removed = await page(deps, '/u/gone/2026');
  assert.match(removed, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(removed, /@gone/);
  const home = await page(deps, '/');
  assert.match(home, /<title>Commit City · Git Rewind/);
  assert.match(home, /og:url" content="https:\/\/rewind\.example\/"/);
  assert.match(await page(deps, '/u/%3Cscript%3E/2026'), /<title>Commit City · Git Rewind/);
});

test('meta tags are escaped and replace only the marked block', () => {
  const tags = metaTags({ title: '"><script>', description: 'a & b', url: 'https://x/', image: 'https://x/i.jpg', imageAlt: "it's" });
  assert.doesNotMatch(tags, /<script>/);
  assert.match(tags, /&quot;&gt;&lt;script&gt;/);
  assert.match(tags, /a &amp; b/);
  const html = injectMeta(`<html>${SHELL}<body></body></html>`, tags);
  assert.equal((html.match(/<title>/g) || []).length, 1);
  assert.match(html, /<!-- meta:end --><\/head><body>/);
});
