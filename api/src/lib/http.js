import { createHash } from 'node:crypto';

export const LOGIN_RE = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
export const FIRST_YEAR = 2008;

export function parseYear(value, now = new Date()) {
  const n = Number(value);
  return Number.isInteger(n) && n >= FIRST_YEAR && n <= now.getUTCFullYear() ? n : null;
}

export const json = (status, body, headers = {}) => ({
  status,
  jsonBody: body,
  headers: { 'Cache-Control': 'no-store', ...headers }
});

export const redirect = (location, headers = {}) => ({
  status: 302,
  headers: { Location: location, 'Cache-Control': 'no-store', ...headers }
});

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function clientIp(req) {
  const h = name => req.headers.get(name) || '';
  const raw = h('x-azure-clientip') || h('x-client-ip') || h('x-forwarded-for').split(',')[0] || 'unknown';
  // Strip the port SWA sometimes appends (IPv4 "1.2.3.4:5678"; IPv6 stays intact).
  return raw.trim().replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1');
}

// IPs are only ever stored hashed and salted.
export const hashIp = (ip, salt) => createHash('sha256').update(`${salt}|${ip}`).digest('hex').slice(0, 32);

export function publicBaseUrl(req, cfg) {
  if (cfg.publicBaseUrl) return cfg.publicBaseUrl;
  const url = new URL(req.url);
  const host = req.headers.get('x-forwarded-host') || url.host;
  const proto = req.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
  return `${proto}://${host}`;
}
