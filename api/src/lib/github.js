import { createSign } from 'node:crypto';

const API = 'https://api.github.com';
const UA = 'github-rewind';

export const formatTimings = t => Object.entries(t || {}).map(([k, v]) => `${k} ${(v / 1000).toFixed(1)}s`).join(', ');

export class GitHubError extends Error {
  constructor(message, status = 502, code = 'upstream') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const b64url = input => Buffer.from(input).toString('base64url');

// With `withErrors`, partial results are returned as { data, errors } so callers can tell a denied field from a
// missing user (GitHub nulls the nearest nullable parent of a field it refuses).
// Every request has a deadline: Node's fetch would otherwise wait up to 5 minutes on a stalled connection.
export async function graphql(token, query, variables = {}, { fetchImpl = fetch, withErrors = false, timeoutMs = 20_000 } = {}) {
  let res, json;
  try {
    res = await fetchImpl(`${API}/graphql`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': UA },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (res.status === 401) throw new GitHubError('GitHub rejected the credentials.', 401, 'auth');
    if (res.status === 403 || res.status === 429) throw new GitHubError('GitHub rate limit reached. Try again shortly.', 429, 'rate');
    if (!res.ok) throw new GitHubError(`GitHub API error ${res.status}.`, 502, 'upstream');
    json = await res.json();
  } catch (error) {
    if (error instanceof GitHubError) throw error;
    if (error.name === 'TimeoutError' || error.name === 'AbortError') throw new GitHubError('GitHub took too long to answer. Try again in a minute.', 504, 'timeout');
    throw new GitHubError(`Could not reach GitHub: ${error.message}`, 502, 'upstream');
  }
  if (json.errors?.length) {
    if (json.errors.some(e => e.type === 'RATE_LIMITED')) throw new GitHubError('GitHub rate limit reached. Try again shortly.', 429, 'rate');
    if (!json.data) throw new GitHubError(json.errors[0]?.message || 'GitHub GraphQL error.', 502, 'upstream');
  }
  return withErrors ? { data: json.data, errors: json.errors || [] } : json.data;
}

export function appJwt(appId, privateKeyPem, now = Date.now()) {
  const iat = Math.floor(now / 1000) - 60;
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ iat, exp: iat + 540, iss: String(appId) }));
  const signature = createSign('RSA-SHA256').update(`${header}.${payload}`).sign(privateKeyPem);
  return `${header}.${payload}.${b64url(signature)}`;
}

let installationToken = null;

// Server-side token for anonymous lookups: a GitHub App installation token (preferred) or a static token for local dev.
export async function getServerToken(cfg, { fetchImpl = fetch } = {}) {
  if (cfg.githubToken) return cfg.githubToken;
  if (!(cfg.githubAppId && cfg.githubAppPrivateKey && cfg.githubAppInstallationId)) {
    throw new GitHubError('Anonymous lookups are not configured on this server. Sign in with GitHub instead.', 503, 'config');
  }
  if (installationToken && installationToken.expiresAt - Date.now() > 5 * 60 * 1000) return installationToken.token;
  const res = await fetchImpl(`${API}/app/installations/${cfg.githubAppInstallationId}/access_tokens`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${appJwt(cfg.githubAppId, cfg.githubAppPrivateKey)}`, Accept: 'application/vnd.github+json', 'User-Agent': UA }
  });
  if (!res.ok) throw new GitHubError(`Could not mint a GitHub App installation token (${res.status}).`, 503, 'config');
  const body = await res.json();
  installationToken = { token: body.token, expiresAt: Date.parse(body.expires_at) };
  return installationToken.token;
}

export async function exchangeCode(cfg, code, redirectUri, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': UA },
    body: JSON.stringify({ client_id: cfg.githubClientId, client_secret: cfg.githubClientSecret, code, redirect_uri: redirectUri })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new GitHubError(body.error_description || 'GitHub sign-in failed.', 401, 'auth');
  return body.access_token;
}

// Tokens are only needed while building the snapshot, so revoke them right after.
export async function revokeToken(cfg, token, { fetchImpl = fetch } = {}) {
  try {
    await fetchImpl(`${API}/applications/${cfg.githubClientId}/token`, {
      method: 'DELETE',
      headers: {
        Authorization: `Basic ${Buffer.from(`${cfg.githubClientId}:${cfg.githubClientSecret}`).toString('base64')}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': UA
      },
      body: JSON.stringify({ access_token: token })
    });
  } catch { /* best effort: GitHub App user tokens also expire on their own */ }
}
