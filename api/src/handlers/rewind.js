import { serverTokenConfigured } from '../lib/config.js';
import { GitHubError, formatTimings } from '../lib/github.js';
import { SCHEMA_VERSION } from '../lib/snapshot.js';
import { LOGIN_RE, parseYear, json, clientIp, hashIp } from '../lib/http.js';
import { defaultDeps } from './deps.js';

export const OPT_OUT_KEY = 'optout';
const SIGN_IN_HINT = 'Sign in with GitHub to build your own city instantly.';

export function isFresh(snapshot, now, cfg) {
  if (snapshot.schemaVersion !== SCHEMA_VERSION) return false;
  if (!snapshot.partialYear) return true;
  return now.getTime() - Date.parse(snapshot.generatedAt) < cfg.currentYearTtlHours * 3600 * 1000;
}

function cacheControl(snapshot, stale) {
  if (stale) return 'public, max-age=60';
  return snapshot.partialYear
    ? 'public, max-age=300, s-maxage=900'
    : 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400';
}

const serve = (snapshot, { stale = false } = {}) =>
  json(200, snapshot, { 'Cache-Control': cacheControl(snapshot, stale), ...(stale ? { 'X-Rewind-Stale': '1' } : {}) });

// GET /api/rewind/{login}/{year}: serve the stored city. Only when anonymous builds are enabled does a missing or
// outdated city get built here, with the server's GitHub App token; otherwise its owner builds it by signing in.
export async function getRewind(req, ctx, deps = defaultDeps()) {
  const { cfg, store } = deps;
  const now = deps.now();
  const login = String(req.params.login || '');
  const year = parseYear(req.params.year, now);
  if (!LOGIN_RE.test(login) || !year) {
    return json(400, { error: 'bad-request', message: 'Use /api/rewind/<github-handle>/<year>.' });
  }

  // A build for this city may already be running: a signed-in user's (the OAuth callback redirected here before it
  // finished) or another visitor's. Wait for it instead of starting a second one.
  const running = deps.builds?.get(login, year);
  if (running) {
    try {
      return serve(await running);
    } catch (error) {
      const known = error instanceof GitHubError;
      return json(known ? error.status : 500, { error: known ? error.code : 'build', message: known ? error.message : 'Signed in, but building your city failed. Please try again in a minute.' });
    }
  }

  const existing = await store.getSnapshot(login, year);
  if (existing && (isFresh(existing, now, cfg) || !cfg.anonymousBuilds)) return serve(existing);
  const refuse = (status, body) => (existing ? serve(existing, { stale: true }) : json(status, body));

  if (!existing && await store.getSnapshot(login, OPT_OUT_KEY)) {
    return json(410, { error: 'opted-out', message: `@${login} has removed their Commit City.` });
  }
  if (!cfg.anonymousBuilds) {
    return json(404, { error: 'not-built', message: `@${login} hasn't built a Commit City for ${year} yet. Is this you? Sign in with GitHub to build it in seconds.` });
  }
  if (!serverTokenConfigured(cfg)) {
    return refuse(503, { error: 'config', message: `Anonymous lookups are not enabled here. ${SIGN_IN_HINT}` });
  }

  const ip = clientIp(req);
  if (cfg.turnstileSecretKey) {
    const token = req.headers.get('x-turnstile-token');
    if (!token && existing) return serve(existing, { stale: true });
    if (!(await deps.verifyTurnstile(cfg.turnstileSecretKey, token, ip))) {
      return json(401, { error: 'challenge', message: 'Confirm you are human to build a new city.' });
    }
  }
  if (deps.budget.remaining < cfg.minGraphqlRemaining && now.getTime() < deps.budget.resetAt) {
    return refuse(503, { error: 'busy', message: `Commit City is very busy right now. ${SIGN_IN_HINT}` });
  }
  const hour = String(Math.floor(now.getTime() / 3_600_000));
  if (await store.increment(`ip-${hashIp(ip, cfg.sessionSecret)}`, hour) > cfg.anonBuildsPerIpPerHour) {
    return refuse(429, { error: 'rate', message: `You've looked up a lot of cities this hour. ${SIGN_IN_HINT}` });
  }
  if (await store.increment('global', hour) > cfg.anonBuildsPerHour) {
    return refuse(503, { error: 'busy', message: `Commit City is very busy right now. ${SIGN_IN_HINT}` });
  }

  // Tracked, so "Remove my city" waits for this build; it re-checks the opt-out before storing anything.
  const build = async () => {
    const token = await deps.getServerToken();
    const { data, rateLimit, timings } = await deps.build(token, login, year, { now, source: 'public', claimed: existing?.claimed ?? null });
    if (timings) ctx.log?.(`built ${login}/${year}: ${formatTimings(timings)}`);
    if (rateLimit) deps.budget = { remaining: rateLimit.remaining, resetAt: Date.parse(rateLimit.resetAt) };
    if (await store.getSnapshot(login, OPT_OUT_KEY)) throw new GitHubError(`@${login} has removed their Commit City.`, 410, 'opted-out');
    await store.putSnapshot(login, year, data);
    return data;
  };
  try {
    // Re-checked right before starting (no await in between): a parallel request may have started one meanwhile.
    const job = deps.builds && (deps.builds.get(login, year) ?? deps.builds.start(login, year, build, { keepFailure: false }));
    return serve(await (job || build()));
  } catch (error) {
    if (error instanceof GitHubError) {
      if (error.code === 'rate') deps.budget = { remaining: 0, resetAt: now.getTime() + 60_000 };
      ctx.warn?.(`rewind ${login}/${year}: ${error.code} ${error.message}`);
      return error.status >= 429 ? refuse(error.status, { error: error.code, message: error.message }) : json(error.status, { error: error.code, message: error.message });
    }
    ctx.error?.(error);
    return refuse(500, { error: 'internal', message: 'Something went wrong while building this city.' });
  }
}
