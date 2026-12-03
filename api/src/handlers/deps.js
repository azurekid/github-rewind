import { getConfig } from '../lib/config.js';
import { createStore } from '../lib/store.js';
import { buildRewind } from '../lib/snapshot.js';
import { BuildTracker } from '../lib/builds.js';
import { graphql, getServerToken, exchangeCode, revokeToken } from '../lib/github.js';
import { verifyTurnstile } from '../lib/turnstile.js';

let defaults = null;

export function defaultDeps() {
  if (defaults) return defaults;
  const cfg = getConfig();
  defaults = {
    cfg,
    store: createStore(cfg),
    now: () => new Date(),
    build: buildRewind,
    builds: new BuildTracker(),
    getServerToken: () => getServerToken(cfg),
    verifyTurnstile,
    exchangeCode: (code, redirectUri) => exchangeCode(cfg, code, redirectUri),
    revokeToken: token => revokeToken(cfg, token),
    viewerLogin: async token => (await graphql(token, 'query { viewer { login } }')).viewer.login,
    // Remaining GraphQL budget of the server token, updated after every anonymous build.
    budget: { remaining: Infinity, resetAt: 0 }
  };
  return defaults;
}
