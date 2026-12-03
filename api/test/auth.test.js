import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getConfig } from '../src/lib/config.js';
import { MemoryStore } from '../src/lib/store.js';
import { BuildTracker } from '../src/lib/builds.js';
import { signState, verifyState, verifyOwner, STATE_COOKIE, OWNER_COOKIE } from '../src/lib/oauth.js';
import { authLogin, authCallback } from '../src/handlers/auth.js';
import { getRewind, OPT_OUT_KEY } from '../src/handlers/rewind.js';

const NOW = new Date('2026-06-01T12:00:00Z');
const SECRET = 'test-secret';

test('state is tamper-proof and expires', () => {
  const state = signState({ n: 'abc', y: 2026, a: 'build', t: NOW.getTime() }, SECRET);
  assert.equal(verifyState(state, SECRET, NOW.getTime()).n, 'abc');
  assert.equal(verifyState(state, 'other-secret', NOW.getTime()), null);
  assert.equal(verifyState(`${state.split('.')[0]}x.${state.split('.')[1]}`, SECRET, NOW.getTime()), null);
  assert.equal(verifyState(state, SECRET, NOW.getTime() + 11 * 60_000), null);
});

function makeDeps() {
  const calls = { revoked: [], builds: [] };
  const deps = {
    cfg: getConfig({ GITHUB_CLIENT_ID: 'cid', GITHUB_CLIENT_SECRET: 'csecret', SESSION_SECRET: SECRET, PUBLIC_BASE_URL: 'https://rewind.example' }),
    store: new MemoryStore(),
    builds: new BuildTracker(),
    now: () => NOW,
    exchangeCode: async code => (code === 'good' ? 'user-token' : Promise.reject(Object.assign(new Error('bad'), { code: 'auth' }))),
    viewerLogin: async () => 'OctoCat',
    revokeToken: async token => { calls.revoked.push(token); },
    build: async (token, login, year, opts) => {
      calls.builds.push({ token, login, year, opts });
      return { data: { user: { login }, year, claimed: opts.claimed } };
    }
  };
  return { deps, calls };
}

async function startLogin(deps, query = '') {
  const res = await authLogin({ url: 'https://rewind.example/api/auth/login', headers: new Headers(), query: new URLSearchParams(query) }, {}, deps);
  const location = new URL(res.headers.Location);
  const nonce = res.headers['Set-Cookie'].match(new RegExp(`${STATE_COOKIE}=([^;]+)`))[1];
  return { res, location, nonce, state: location.searchParams.get('state') };
}

const callback = (deps, { code = 'good', state, cookie }) => authCallback({
  url: 'https://rewind.example/api/auth/callback',
  headers: new Headers(cookie ? { cookie } : {}),
  query: new URLSearchParams({ code, state })
}, {}, deps);

test('login redirects to GitHub with a signed state and HttpOnly cookie', async () => {
  const { deps } = makeDeps();
  const { res, location } = await startLogin(deps, 'year=2025');
  assert.equal(res.status, 302);
  assert.equal(location.origin + location.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(location.searchParams.get('redirect_uri'), 'https://rewind.example/api/auth/callback');
  assert.match(res.headers['Set-Cookie'], /HttpOnly; Secure; SameSite=Lax/);
  assert.equal(verifyState(location.searchParams.get('state'), SECRET, NOW.getTime()).y, 2025);
});

test('callback builds a claimed snapshot with the user token and revokes it', async () => {
  const { deps, calls } = makeDeps();
  const { state, nonce } = await startLogin(deps, 'year=2025');
  const res = await callback(deps, { state, cookie: `${STATE_COOKIE}=${nonce}` });
  assert.equal(res.headers.Location, '/u/OctoCat/2025?claimed=1');
  const owner = res.headers['Set-Cookie'].find(c => c.startsWith(`${OWNER_COOKIE}=`));
  assert.match(owner, /; Path=\/api\/card; HttpOnly; Secure; SameSite=Strict;/);
  assert.equal(verifyOwner(owner.split(';')[0].split('=')[1], SECRET, NOW.getTime()), 'OctoCat');
  await deps.builds.get('octocat', 2025);
  assert.equal(calls.builds[0].token, 'user-token');
  assert.ok(calls.builds[0].opts.claimed);
  assert.deepEqual(calls.revoked, ['user-token']);
  assert.ok(await deps.store.getSnapshot('octocat', 2025));
});

test('callback redirects before the build finishes and /api/rewind waits for it', async () => {
  const { deps, calls } = makeDeps();
  let finish;
  deps.build = (token, login, year, opts) => new Promise(resolve => { finish = () => resolve({ data: { user: { login }, year, claimed: opts.claimed } }); });
  const { state, nonce } = await startLogin(deps, 'year=2025');
  const res = await callback(deps, { state, cookie: `${STATE_COOKIE}=${nonce}` });
  assert.equal(res.headers.Location, '/u/OctoCat/2025?claimed=1');
  assert.deepEqual(calls.revoked, []);

  const pending = getRewind({ params: { login: 'octocat', year: '2025' }, headers: new Headers() }, {}, deps);
  while (!finish) await new Promise(resolve => setTimeout(resolve, 1));
  finish();
  const city = await pending;
  assert.equal(city.status, 200);
  assert.ok(city.jsonBody.claimed);
  assert.deepEqual(calls.revoked, ['user-token']);
});

test('a failed sign-in build is reported to the city page', async () => {
  const { deps, calls } = makeDeps();
  deps.build = async () => { throw new Error('GitHub timed out'); };
  const { state, nonce } = await startLogin(deps, 'year=2025');
  await callback(deps, { state, cookie: `${STATE_COOKIE}=${nonce}` });
  const city = await getRewind({ params: { login: 'octocat', year: '2025' }, headers: new Headers() }, {}, deps);
  assert.equal(city.status, 500);
  assert.equal(city.jsonBody.error, 'build');
  assert.deepEqual(calls.revoked, ['user-token']);
});

test('callback rejects a missing or mismatched state cookie (CSRF)', async () => {
  const { deps, calls } = makeDeps();
  const { state } = await startLogin(deps);
  assert.equal((await callback(deps, { state })).headers.Location, '/?error=state');
  assert.equal((await callback(deps, { state, cookie: `${STATE_COOKIE}=other` })).headers.Location, '/?error=state');
  assert.equal(calls.builds.length, 0);
});

test('delete action removes snapshots and records an opt-out', async () => {
  const { deps, calls } = makeDeps();
  await deps.store.putSnapshot('octocat', 2025, { user: { login: 'OctoCat' } });
  const { state, nonce } = await startLogin(deps, 'action=delete');
  const res = await callback(deps, { state, cookie: `${STATE_COOKIE}=${nonce}` });
  assert.equal(res.headers.Location, '/?deleted=1');
  assert.equal(await deps.store.getSnapshot('octocat', 2025), null);
  assert.ok(await deps.store.getSnapshot('octocat', OPT_OUT_KEY));
  assert.deepEqual(calls.revoked, ['user-token']);
});

test('removing a city waits for a running sign-in build, so the city stays removed', async () => {
  const { deps } = makeDeps();
  let finish;
  deps.build = (token, login, year, opts) => new Promise(resolve => { finish = () => resolve({ data: { user: { login }, year, claimed: opts.claimed } }); });
  const signIn = await startLogin(deps, 'year=2025');
  await callback(deps, { state: signIn.state, cookie: `${STATE_COOKIE}=${signIn.nonce}` });

  const remove = await startLogin(deps, 'action=delete');
  const deleting = callback(deps, { state: remove.state, cookie: `${STATE_COOKIE}=${remove.nonce}` });
  await new Promise(resolve => setTimeout(resolve, 10)); // the delete gets ahead of the still-running build
  while (!finish) await new Promise(resolve => setTimeout(resolve, 1));
  finish();
  assert.equal((await deleting).headers.Location, '/?deleted=1');
  assert.equal(await deps.store.getSnapshot('octocat', 2025), null);
  assert.ok(await deps.store.getSnapshot('octocat', OPT_OUT_KEY));
  const city = await getRewind({ params: { login: 'octocat', year: '2025' }, headers: new Headers() }, {}, deps);
  assert.equal(city.status, 410);
});

test('signing in again clears a previous opt-out', async () => {
  const { deps } = makeDeps();
  await deps.store.putSnapshot('octocat', OPT_OUT_KEY, { optedOutAt: 'x' });
  const { state, nonce } = await startLogin(deps);
  await callback(deps, { state, cookie: `${STATE_COOKIE}=${nonce}` });
  await deps.builds.get('octocat', NOW.getUTCFullYear());
  assert.equal(await deps.store.getSnapshot('octocat', OPT_OUT_KEY), null);
});

test('failed code exchange redirects with an auth error', async () => {
  const { deps, calls } = makeDeps();
  const { state, nonce } = await startLogin(deps);
  const res = await callback(deps, { code: 'bad', state, cookie: `${STATE_COOKIE}=${nonce}` });
  assert.equal(res.headers.Location, '/?error=auth');
  assert.equal(calls.revoked.length, 0);
});
