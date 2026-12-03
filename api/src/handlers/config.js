import { loginEnabled, anonymousBuildsEnabled } from '../lib/config.js';
import { json } from '../lib/http.js';
import { defaultDeps } from './deps.js';

// GET /api/config: what the frontend may offer on this deployment.
export async function getClientConfig(req, ctx, deps = defaultDeps()) {
  const { cfg } = deps;
  return json(200, {
    githubLogin: loginEnabled(cfg),
    // Opening a city that was already built always works; building a new one without signing in only when enabled.
    anonymousLookups: true,
    anonymousBuilds: anonymousBuildsEnabled(cfg),
    turnstileSiteKey: cfg.turnstileSecretKey ? cfg.turnstileSiteKey || null : null,
    currentYear: deps.now().getUTCFullYear()
  }, { 'Cache-Control': 'public, max-age=300' });
}
