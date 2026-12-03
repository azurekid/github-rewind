import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const STATE_MAX_AGE_MS = 10 * 60 * 1000;
export const STATE_COOKIE = 'rw_oauth';
// Proves "I signed in as <login>" to the card upload endpoint only; it carries no GitHub token.
export const OWNER_COOKIE = 'rw_owner';
export const OWNER_MAX_AGE_MS = 24 * 3600 * 1000;

const hmac = (data, secret) => createHmac('sha256', secret).update(data).digest('base64url');

export const newNonce = () => randomBytes(16).toString('base64url');

export function signState(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmac(body, secret)}`;
}

export function verifyState(state, secret, now = Date.now(), maxAgeMs = STATE_MAX_AGE_MS) {
  if (typeof state !== 'string' || !state.includes('.')) return null;
  const [body, sig] = state.split('.');
  const expected = Buffer.from(hmac(body, secret));
  const actual = Buffer.from(sig || '');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof payload.t !== 'number' || now - payload.t > maxAgeMs || payload.t > now + 60_000) return null;
    return payload;
  } catch {
    return null;
  }
}

export function stateCookie(nonce, { clear = false } = {}) {
  return `${STATE_COOKIE}=${clear ? '' : nonce}; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=${clear ? 0 : 600}`;
}

export const ownerToken = (login, secret, now = Date.now()) => signState({ p: 'owner', l: login, t: now }, secret);

// The signed-in login, or null.
export function verifyOwner(token, secret, now = Date.now()) {
  const payload = secret ? verifyState(token, secret, now, OWNER_MAX_AGE_MS) : null;
  return payload?.p === 'owner' && typeof payload.l === 'string' ? payload.l : null;
}

export function ownerCookie(token) {
  return `${OWNER_COOKIE}=${token}; Path=/api/card; HttpOnly; Secure; SameSite=Strict; Max-Age=${OWNER_MAX_AGE_MS / 1000}`;
}
