import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getConfig } from '../src/lib/config.js';
import { MemoryStore } from '../src/lib/store.js';
import { GitHubError } from '../src/lib/github.js';
import { SCHEMA_VERSION } from '../src/lib/snapshot.js';
import { getRewind, OPT_OUT_KEY } from '../src/handlers/rewind.js';
import { BuildTracker } from '../src/lib/builds.js';

const NOW = new Date('2026-06-01T12:00:00Z');

function makeDeps(env = {}, overrides = {}) {
  const builds = [];
  const deps = {
    cfg: getConfig({ ANONYMOUS_BUILDS: 'true', GITHUB_TOKEN: 'server', SESSION_SECRET: 's', ANON_BUILDS_PER_IP_PER_HOUR: '2', ...env }),
    store: new MemoryStore(),
    now: () => NOW,
    getServerToken: async () => 'server',
    verifyTurnstile: async (_secret, token) => token === 'good',
    budget: { remaining: Infinity, resetAt: 0 },
    build: async (token, login, year, opts) => {
      builds.push({ token, login, year, opts });
      return { data: snapshot(login, year, opts), rateLimit: { remaining: 4000, resetAt: '2026-06-01T13:00:00Z' } };
    },
    ...overrides
  };
  return { deps, builds };
}

const snapshot = (login, year, { generatedAt = NOW.toISOString(), partialYear = true, claimed = null } = {}) =>
  ({ schemaVersion: SCHEMA_VERSION, generatedAt, partialYear, claimed, year, user: { login } });

const req = (login, year, { ip = '1.2.3.4', headers = {} } = {}) => ({
  params: { login, year: String(year) },
  headers: new Headers({ 'x-forwarded-for': ip, ...headers })
});

test('rejects invalid handles and years', async () => {
  const { deps } = makeDeps();
  assert.equal((await getRewind(req('bad--name', 2026), {}, deps)).status, 400);
  assert.equal((await getRewind(req('octocat', 2031), {}, deps)).status, 400);
});

test('builds once, then serves the cached snapshot without calling GitHub', async () => {
  const { deps, builds } = makeDeps();
  const first = await getRewind(req('OctoCat', 2026), {}, deps);
  assert.equal(first.status, 200);
  const second = await getRewind(req('octocat', 2026, { ip: '9.9.9.9' }), {}, deps);
  assert.equal(second.status, 200);
  assert.equal(builds.length, 1);
  assert.match(second.headers['Cache-Control'], /public/);
});

test('completed years are cached indefinitely, the current year for 30 days', async () => {
  const { deps, builds } = makeDeps();
  await deps.store.putSnapshot('old', 2025, snapshot('old', 2025, { generatedAt: '2026-01-10T00:00:00Z', partialYear: false }));
  await deps.store.putSnapshot('recent', 2026, snapshot('recent', 2026, { generatedAt: '2026-05-05T00:00:00Z' }));
  await deps.store.putSnapshot('expired', 2026, snapshot('expired', 2026, { generatedAt: '2026-04-30T00:00:00Z' }));
  for (const login of ['old', 'recent', 'expired']) await getRewind(req(login, login === 'old' ? 2025 : 2026), {}, deps);
  assert.deepEqual(builds.map(b => b.login), ['expired']);
});

test('per-IP limit returns 429 for new cities but still serves stale ones', async () => {
  const { deps } = makeDeps();
  await getRewind(req('a', 2026), {}, deps);
  await getRewind(req('b', 2026), {}, deps);
  const limited = await getRewind(req('c', 2026), {}, deps);
  assert.equal(limited.status, 429);
  await deps.store.putSnapshot('d', 2026, snapshot('d', 2026, { generatedAt: '2026-01-01T00:00:00Z' }));
  const stale = await getRewind(req('d', 2026), {}, deps);
  assert.equal(stale.status, 200);
  assert.equal(stale.headers['X-Rewind-Stale'], '1');
});

test('low GraphQL budget pauses anonymous builds', async () => {
  const { deps } = makeDeps();
  deps.budget = { remaining: 10, resetAt: NOW.getTime() + 60_000 };
  assert.equal((await getRewind(req('a', 2026), {}, deps)).status, 503);
});

test('Turnstile is required for new builds when configured', async () => {
  const { deps, builds } = makeDeps({ TURNSTILE_SECRET_KEY: 'x' });
  assert.equal((await getRewind(req('a', 2026), {}, deps)).status, 401);
  assert.equal((await getRewind(req('a', 2026, { headers: { 'x-turnstile-token': 'bad' } }), {}, deps)).status, 401);
  assert.equal((await getRewind(req('a', 2026, { headers: { 'x-turnstile-token': 'good' } }), {}, deps)).status, 200);
  assert.equal(builds.length, 1);
});

test('opted-out users are not rebuilt anonymously', async () => {
  const { deps, builds } = makeDeps();
  await deps.store.putSnapshot('gone', OPT_OUT_KEY, { optedOutAt: NOW.toISOString() });
  assert.equal((await getRewind(req('gone', 2026), {}, deps)).status, 410);
  assert.equal(builds.length, 0);
});

test('anonymous rebuilds keep the claimed marker', async () => {
  const { deps, builds } = makeDeps();
  await deps.store.putSnapshot('me', 2026, snapshot('me', 2026, { generatedAt: '2026-01-01T00:00:00Z', claimed: '2026-01-01T00:00:00Z' }));
  await getRewind(req('me', 2026), {}, deps);
  assert.equal(builds[0].opts.claimed, '2026-01-01T00:00:00Z');
});

test('maps GitHub errors to HTTP statuses', async () => {
  const { deps } = makeDeps({}, { build: async () => { throw new GitHubError('nope', 404, 'not-found'); } });
  const res = await getRewind(req('ghost', 2026), {}, deps);
  assert.equal(res.status, 404);
  assert.equal(res.jsonBody.error, 'not-found');
});

test('concurrent lookups share one anonymous build', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const { deps, builds } = makeDeps();
  const build = deps.build;
  Object.assign(deps, { builds: new BuildTracker(), build: async (...args) => { await gate; return build(...args); } });
  const pending = [getRewind(req('busy', 2026), {}, deps), getRewind(req('busy', 2026, { ip: '5.6.7.8' }), {}, deps)];
  await new Promise(resolve => setTimeout(resolve, 5));
  release();
  assert.deepEqual((await Promise.all(pending)).map(res => res.status), [200, 200]);
  assert.equal(builds.length, 1);
});

test('an anonymous build that finishes after an opt-out is not stored', async () => {
  const { deps } = makeDeps();
  const build = deps.build;
  deps.build = async (...args) => {
    await deps.store.putSnapshot('leaving', OPT_OUT_KEY, { optedOutAt: NOW.toISOString() });
    return build(...args);
  };
  const res = await getRewind(req('leaving', 2026), {}, deps);
  assert.equal(res.status, 410);
  assert.equal(await deps.store.getSnapshot('leaving', 2026), null);
});

test('by default visitors only open cities that were already built, and never trigger a GitHub build', async () => {
  const { deps, builds } = makeDeps({ ANONYMOUS_BUILDS: '' });
  const missing = await getRewind(req('newcomer', 2026), {}, deps);
  assert.equal(missing.status, 404);
  assert.equal(missing.jsonBody.error, 'not-built');
  await deps.store.putSnapshot('old', 2026, snapshot('old', 2026, { generatedAt: '2025-01-01T00:00:00Z' }));
  const outdated = await getRewind(req('old', 2026), {}, deps);
  assert.equal(outdated.status, 200);
  assert.equal(outdated.headers['X-Rewind-Stale'], undefined);
  await deps.store.putSnapshot('gone', OPT_OUT_KEY, { optedOutAt: NOW.toISOString() });
  assert.equal((await getRewind(req('gone', 2026), {}, deps)).status, 410);
  assert.equal(builds.length, 0);
});
