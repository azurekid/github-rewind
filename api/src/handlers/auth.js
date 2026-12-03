import { randomUUID } from 'node:crypto';
import { loginEnabled } from '../lib/config.js';
import { GitHubError, formatTimings } from '../lib/github.js';
import { parseYear, redirect, parseCookies, publicBaseUrl } from '../lib/http.js';
import { newNonce, signState, verifyState, stateCookie, STATE_COOKIE, ownerToken, ownerCookie } from '../lib/oauth.js';
import { defaultDeps } from './deps.js';
import { OPT_OUT_KEY } from './rewind.js';

const callbackUrl = (req, cfg) => `${publicBaseUrl(req, cfg)}/api/auth/callback`;

// GET /api/auth/login?year=2026[&action=delete]: start the GitHub App user authorization flow.
export async function authLogin(req, ctx, deps = defaultDeps()) {
  const { cfg } = deps;
  const now = deps.now();
  if (!loginEnabled(cfg)) return redirect('/?error=login-unavailable');
  const action = req.query.get('action') === 'delete' ? 'delete' : 'build';
  const year = parseYear(req.query.get('year'), now) ?? now.getUTCFullYear();
  const nonce = newNonce();
  const state = signState({ n: nonce, y: year, a: action, t: now.getTime() }, cfg.sessionSecret);
  const url = new URL('https://github.com/login/oauth/authorize');
  url.searchParams.set('client_id', cfg.githubClientId);
  url.searchParams.set('redirect_uri', callbackUrl(req, cfg));
  url.searchParams.set('state', state);
  return redirect(url.toString(), { 'Set-Cookie': stateCookie(nonce) });
}

// GET /api/auth/callback: exchange the code, then redirect to the city page right away. Building the snapshot
// (two heavy GraphQL queries) continues in the background; the city page waits for it via /api/rewind.
export async function authCallback(req, ctx, deps = defaultDeps()) {
  const { cfg, store } = deps;
  const now = deps.now();
  const done = location => redirect(location, { 'Set-Cookie': stateCookie('', { clear: true }) });
  if (!loginEnabled(cfg)) return done('/?error=login-unavailable');
  if (req.query.get('error')) return done('/?error=denied');

  const payload = verifyState(req.query.get('state'), cfg.sessionSecret, now.getTime());
  const nonce = parseCookies(req.headers.get('cookie') || '')[STATE_COOKIE];
  const code = req.query.get('code');
  if (!payload || !nonce || payload.n !== nonce || !code) return done('/?error=state');

  let token = null;
  try {
    token = await deps.exchangeCode(code, callbackUrl(req, cfg));
    const login = await deps.viewerLogin(token);
    if (payload.a === 'delete') {
      // Opt out first: any build that starts from now on refuses to store, and builds already running are awaited.
      await store.putSnapshot(login, OPT_OUT_KEY, { optedOutAt: now.toISOString(), id: randomUUID() });
      await deps.builds.settle(login);
      await store.deleteSnapshots(login, { keep: [OPT_OUT_KEY] });
      return done('/?deleted=1');
    }
    const year = parseYear(payload.y, now) ?? now.getUTCFullYear();
    deps.builds.start(login, year, claimedBuild(deps, ctx, token, login, year, now)).catch(error => ctx.error?.(error));
    token = null; // the background build owns the token now and revokes it
    return redirect(`/u/${encodeURIComponent(login)}/${year}?claimed=1`, {
      'Set-Cookie': [stateCookie('', { clear: true }), ownerCookie(ownerToken(login, cfg.sessionSecret, now.getTime()))]
    });
  } catch (error) {
    ctx.error?.(error);
    return done(`/?error=${error.code === 'auth' ? 'auth' : 'build'}`);
  } finally {
    if (token) await deps.revokeToken(token);
  }
}

// Builds and stores the signed-in user's snapshot. The token is revoked as soon as the GitHub queries finish.
// Signing in clears an earlier opt-out, but not one recorded while this build was running ("Remove my city").
function claimedBuild(deps, ctx, token, login, year, now) {
  return async () => {
    const before = (await deps.store.getSnapshot(login, OPT_OUT_KEY))?.id ?? null;
    let data;
    try {
      let timings;
      ({ data, timings } = await deps.build(token, login, year, { now, source: 'github-login', claimed: now.toISOString() }));
      if (timings) ctx.log?.(`built ${login}/${year} (sign-in): ${formatTimings(timings)}`);
    } finally {
      deps.revokeToken(token); // best effort and never rejects, so storing doesn't wait for it
    }
    const after = await deps.store.getSnapshot(login, OPT_OUT_KEY);
    if (after && (after.id ?? null) !== before) throw new GitHubError(`@${login} has removed their Commit City.`, 410, 'opted-out');
    await Promise.all([after && deps.store.deleteSnapshot(login, OPT_OUT_KEY), deps.store.putSnapshot(login, year, data)]);
    return data;
  };
}
