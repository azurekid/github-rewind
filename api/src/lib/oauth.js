import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const STATE_MAX_AGE_MS = 10 * 60 * 1000;
export const STATE_COOKIE = 'rw_oauth';

const hmac = (data, secret) => createHmac('sha256', secret).update(data).digest('base64url');

export const newNonce = () => randomBytes(16).toString('base64url');

export function signState(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmac(body, secret)}`;
}

export function verifyState(state, secret, now = Date.now()) {
  if (typeof state !== 'string' || !state.includes('.')) return null;
  const [body, sig] = state.split('.');
  const expected = Buffer.from(hmac(body, secret));
  const actual = Buffer.from(sig || '');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof payload.t !== 'number' || now - payload.t > STATE_MAX_AGE_MS || payload.t > now + 60_000) return null;
    return payload;
  } catch {
    return null;
  }
}

export function stateCookie(nonce, { clear = false } = {}) {
  return `${STATE_COOKIE}=${clear ? '' : nonce}; Path=/api/auth; HttpOnly; Secure; SameSite=Lax; Max-Age=${clear ? 0 : 600}`;
}
