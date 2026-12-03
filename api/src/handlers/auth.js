import { loginEnabled } from '../lib/config.js';
import { parseYear, redirect, parseCookies, publicBaseUrl } from '../lib/http.js';
import { newNonce, signState, verifyState, stateCookie, STATE_COOKIE } from '../lib/oauth.js';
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

// GET /api/auth/callback: build (or delete) the signed-in user's snapshot, then discard their token.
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
      await store.deleteSnapshots(login);
      await store.putSnapshot(login, OPT_OUT_KEY, { optedOutAt: now.toISOString() });
      return done('/?deleted=1');
    }
    const year = parseYear(payload.y, now) ?? now.getUTCFullYear();
    const { data } = await deps.build(token, login, year, { now, source: 'github-login', claimed: now.toISOString() });
    await store.deleteSnapshot(login, OPT_OUT_KEY);
    await store.putSnapshot(login, year, data);
    return done(`/u/${encodeURIComponent(data.user.login)}/${year}?claimed=1`);
  } catch (error) {
    ctx.error?.(error);
    return done(`/?error=${error.code === 'auth' ? 'auth' : 'build'}`);
  } finally {
    if (token) await deps.revokeToken(token);
  }
}
