import { LOGIN_RE, parseYear, publicBaseUrl } from '../lib/http.js';
import { metaTags, injectMeta } from '../lib/meta.js';
import { defaultDeps } from './deps.js';
import { OPT_OUT_KEY } from './rewind.js';

const fmt = n => Number(n).toLocaleString('en-US');
const CITY_RE = /^\/u\/([^/]+)(?:\/(\d{4}))?\/?$/;
const PITCH = 'Turn a year of GitHub contributions into a 3D cyberpunk city you can walk through. Every tower is a day of commits.';

// Fills in the app shell's title, description and link-preview tags for this URL. Reads only stored data (never GitHub),
// and falls back to the site defaults if anything is missing or the store is unavailable.
export async function renderShell(html, req, ctx, deps = defaultDeps()) {
  const base = publicBaseUrl(req, deps.cfg);
  const fallback = {
    title: 'Commit City · Git Rewind: your GitHub year as a neon city',
    description: `${PITCH} Sign in with GitHub or look up any public profile.`,
    url: `${base}/`,
    image: `${base}/assets/og.jpg`,
    imageAlt: 'A neon cyberpunk city at night, mirrored in a wet street, built from a year of GitHub contributions.'
  };
  const match = new URL(req.url).pathname.match(CITY_RE);
  let login = '';
  try { login = match ? decodeURIComponent(match[1]).replace(/^@/, '') : ''; } catch { /* malformed escape */ }
  if (!LOGIN_RE.test(login)) return injectMeta(html, metaTags(fallback));

  const now = deps.now();
  const year = parseYear(match[2], now) ?? now.getUTCFullYear();
  const url = `${base}/u/${encodeURIComponent(login)}/${year}`;
  const title = `@${login}’s Commit City ${year} · Git Rewind`;
  try {
    const [snapshot, optOut, hasImage] = await Promise.all([
      deps.store.getSnapshot(login, year), deps.store.getSnapshot(login, OPT_OUT_KEY), deps.store.hasImage(login, year)
    ]);
    if (optOut) return injectMeta(html, metaTags({ ...fallback, noindex: true }));
    if (!snapshot?.user) return injectMeta(html, metaTags({ ...fallback, title, url, description: `Walk through @${login}’s ${year} on GitHub, rebuilt as a neon city. ${PITCH}` }));
    const name = snapshot.user.login || login;
    const so = snapshot.partialYear ? ' so far' : '';
    return injectMeta(html, metaTags({
      title: `@${name}’s Commit City ${year} · Git Rewind`,
      description: `${fmt(snapshot.total ?? 0)} contributions, ${fmt(snapshot.activeDays ?? 0)} active days and a ${snapshot.streak?.longest ?? 0}-day streak${so}. Walk through @${name}’s ${year} on GitHub, rebuilt as a neon cyberpunk city.`,
      url,
      image: hasImage ? `${base}/og/${encodeURIComponent(login.toLowerCase())}/${year}.jpg?v=${Date.parse(snapshot.generatedAt) || 0}` : fallback.image,
      imageAlt: `@${name}’s GitHub year as a neon city at night: one tower per day of contributions.`
    }));
  } catch (error) {
    ctx.warn?.(`meta ${login}/${year}: ${error.message}`);
    return injectMeta(html, metaTags({ ...fallback, title, url }));
  }
}
