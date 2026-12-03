import { LOGIN_RE, parseYear, json, parseCookies } from '../lib/http.js';
import { OWNER_COOKIE, verifyOwner } from '../lib/oauth.js';
import { defaultDeps } from './deps.js';
import { OPT_OUT_KEY } from './rewind.js';

export const MAX_CARD_BYTES = 600 * 1024;
const UPLOADS_PER_HOUR = 20;
const isJpeg = buf => Buffer.isBuffer(buf) && buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;

// PUT /api/card/{login}/{year}: the signed-in owner's browser uploads its rendered 1200 × 630 link-preview image.
// Only the owner can set it (rw_owner cookie from the GitHub sign-in), and only for a city that exists.
export async function putCard(req, ctx, deps = defaultDeps()) {
  const { cfg, store } = deps;
  const now = deps.now();
  const login = String(req.params.login || '');
  const year = parseYear(req.params.year, now);
  if (!LOGIN_RE.test(login) || !year) return json(400, { error: 'bad-request', message: 'Use /api/card/<github-handle>/<year>.' });

  const owner = verifyOwner(parseCookies(req.headers.get('cookie') || '')[OWNER_COOKIE], cfg.sessionSecret, now.getTime());
  if (!owner || owner.toLowerCase() !== login.toLowerCase()) {
    return json(403, { error: 'forbidden', message: 'Only the signed-in owner can set the preview image of a city.' });
  }
  if (!isJpeg(req.body)) return json(415, { error: 'type', message: 'Send the preview as a JPEG image.' });
  if (req.body.length > MAX_CARD_BYTES) return json(413, { error: 'size', message: 'The preview image is too large.' });

  const hour = String(Math.floor(now.getTime() / 3_600_000));
  if (await store.increment(`card-${login.toLowerCase()}`, hour) > UPLOADS_PER_HOUR) {
    return json(429, { error: 'rate', message: 'Too many preview uploads. Try again later.' });
  }
  if (await store.getSnapshot(login, OPT_OUT_KEY)) return json(410, { error: 'opted-out', message: `@${login} has removed their Commit City.` });
  if (!(await store.getSnapshot(login, year))) return json(404, { error: 'not-found', message: 'Build the city first.' });

  await store.putImage(login, year, req.body);
  return json(200, { ok: true });
}

// GET /og/{login}/{year}.jpg: a city's link-preview image, or the default one.
export async function getCardImage(req, ctx, deps = defaultDeps()) {
  const login = String(req.params.login || '');
  const year = parseYear(req.params.year, deps.now());
  const image = LOGIN_RE.test(login) && year ? await deps.store.getImage(login, year) : null;
  if (!image) return { status: 302, headers: { Location: '/assets/og.jpg', 'Cache-Control': 'public, max-age=300' } };
  return { status: 200, headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600' }, body: image };
}
