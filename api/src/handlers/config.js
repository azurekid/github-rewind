import { loginEnabled, serverTokenConfigured } from '../lib/config.js';
import { json } from '../lib/http.js';
import { defaultDeps } from './deps.js';

// GET /api/config: what the frontend may offer on this deployment.
export async function getClientConfig(req, ctx, deps = defaultDeps()) {
  const { cfg } = deps;
  return json(200, {
    githubLogin: loginEnabled(cfg),
    anonymousLookups: serverTokenConfigured(cfg),
    turnstileSiteKey: cfg.turnstileSecretKey ? cfg.turnstileSiteKey || null : null,
    currentYear: deps.now().getUTCFullYear()
  }, { 'Cache-Control': 'public, max-age=300' });
}
