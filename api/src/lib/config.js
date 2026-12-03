const int = (value, fallback) => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

// Accepts a PEM with real or escaped newlines, or a base64-encoded PEM (easier to paste into app settings).
function readPrivateKey(raw = '') {
  if (!raw) return '';
  if (raw.includes('BEGIN')) return raw.replace(/\\n/g, '\n');
  try { return Buffer.from(raw, 'base64').toString('utf8'); } catch { return ''; }
}

export function getConfig(env = process.env) {
  return {
    publicBaseUrl: (env.PUBLIC_BASE_URL || '').replace(/\/+$/, ''),
    githubClientId: env.GITHUB_CLIENT_ID || '',
    githubClientSecret: env.GITHUB_CLIENT_SECRET || '',
    githubAppId: env.GITHUB_APP_ID || '',
    githubAppPrivateKey: readPrivateKey(env.GITHUB_APP_PRIVATE_KEY),
    githubAppInstallationId: env.GITHUB_APP_INSTALLATION_ID || '',
    githubToken: env.GITHUB_TOKEN || '',
    sessionSecret: env.SESSION_SECRET || '',
    storageConnectionString: env.STORAGE_CONNECTION_STRING || '',
    localDataDir: env.LOCAL_DATA_DIR || '.data',
    // On unless ANONYMOUS_BUILDS=false: visitors can build any public profile with the server token. With false, they only
    // open cities that were already built and only a signed-in owner builds one, so lookups never spend the server's quota.
    anonymousBuilds: env.ANONYMOUS_BUILDS !== 'false',
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || '',
    turnstileSecretKey: env.TURNSTILE_SECRET_KEY || '',
    anonBuildsPerIpPerHour: int(env.ANON_BUILDS_PER_IP_PER_HOUR, 10),
    anonBuildsPerHour: int(env.ANON_BUILDS_PER_HOUR, 300),
    minGraphqlRemaining: int(env.MIN_GRAPHQL_REMAINING, 500),
    // Current-year cities are rebuilt at most once a month (signing in always rebuilds); past years never change.
    currentYearTtlHours: int(env.CURRENT_YEAR_TTL_HOURS, 30 * 24)
  };
}

export const loginEnabled = cfg => Boolean(cfg.githubClientId && cfg.githubClientSecret && cfg.sessionSecret);
export const anonymousBuildsEnabled = cfg => cfg.anonymousBuilds && serverTokenConfigured(cfg);
export const serverTokenConfigured = cfg => Boolean(cfg.githubToken || (cfg.githubAppId && cfg.githubAppPrivateKey && cfg.githubAppInstallationId));
