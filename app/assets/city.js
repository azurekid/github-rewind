import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { createMusic, BAR_SECONDS, MISSION_BARS } from './music.js';

const $ = s => document.querySelector(s);
const $$ = s => Array.from(document.querySelectorAll(s));
const fmt = n => Number(n).toLocaleString('en-US');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const mobile = matchMedia('(max-width: 980px), (max-height: 500px)').matches || (matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 768);
const portraitPhoneQuery = matchMedia('(pointer: coarse) and (orientation: portrait) and (max-width: 600px)');
const HANDLE_RE = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WEEKDAY_FULL = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const PALETTE = { y: '#fcee0a', c: '#02d7f2', r: '#ff003c', m: '#ff2bd6', g: '#5dff8c' };

const params = new URLSearchParams(location.search);
const THIS_YEAR = new Date().getFullYear();
const DEMO = { login: 'azurekid', year: 2026, url: '/assets/demo/azurekid-2026.json' };
const cityPath = (handle, y) => `/u/${encodeURIComponent(handle)}/${y}`;
const route = location.pathname.match(/^\/u\/([^/]+)(?:\/(\d{4}))?\/?$/);
const requested = decodeURIComponent(route?.[1] || params.get('user') || '').trim().replace(/^@/, '');
const demo = !HANDLE_RE.test(requested);
let login = demo ? DEMO.login : requested.toLowerCase();
const yearRaw = Number(route?.[2] || params.get('year'));
const year = demo ? DEMO.year : (yearRaw >= 2008 && yearRaw <= THIS_YEAR ? yearRaw : THIS_YEAR);
let CONFIG = { githubLogin: false, anonymousLookups: true, anonymousBuilds: false, turnstileSiteKey: null };
// Old ?user=&year= links and the bare /u/<handle> form normalise to /u/<handle>/<year>.
if (!demo && location.pathname !== cityPath(requested, year)) history.replaceState(null, '', cityPath(requested, year) + location.hash);

/* ---------- Loader ---------- */
const bootLines = [];
function setLoader(text, pct, log) {
  $('#loader-text').textContent = text;
  $('#loader-progress').style.width = `${pct}%`;
  if (log) {
    bootLines.push(`> ${log}`);
    $('#loader-log').textContent = bootLines.slice(-5).join('\n');
  }
}

class LoadError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

async function loadConfig() {
  try {
    const res = await fetch('/api/config', { cache: 'no-cache' });
    if (res.ok) CONFIG = { ...CONFIG, ...(await res.json()) };
  } catch { /* static hosting without the API: lookups will report the error */ }
}

// Cities built so far and the top committers among their builders; shown on the demo city only.
let STATS = null;
async function loadStats() {
  try {
    const res = await fetch('/api/stats');
    if (res.ok) STATS = await res.json();
  } catch { /* static hosting without the API: the demo just shows its profile */ }
}

function scoreboardWidget() {
  const board = STATS.scoreboard || [];
  const avatar = url => (url ? `<img src="${esc(url)}${url.includes('?') ? '&' : '?'}s=48" alt="" crossorigin="anonymous">` : '');
  return `<div class="panel-tag">// SCOREBOARD · TOP COMMITTERS</div>
    <div class="stat-grid"><div class="stat"><b>${fmt(STATS.cities)}</b><span>${STATS.cities === 1 ? 'City' : 'Cities'} built</span></div><div class="stat"><b>${fmt(STATS.players)}</b><span>${STATS.players === 1 ? 'Builder' : 'Builders'}</span></div></div>
    ${board.length ? `<ol class="rank scoreboard" style="margin-top:.625rem">${board.map((p, i) => `<li><span class="n">${String(i + 1).padStart(2, '0')}</span><a class="name" href="${cityPath(p.login, p.year)}" title="@${esc(p.login)} · ${p.year} · ${fmt(p.total)} contributions">${avatar(p.avatar)}@${esc(p.login)} <small>${p.year}</small></a><span class="v">${fmt(p.commits)}</span></li>`).join('')}</ol>
    <p class="fine">BEST YEAR'S COMMITS PER BUILDER. BUILD YOURS TO GET ON THE BOARD.</p>` : '<p class="fine">NO CITIES YET. BE THE FIRST ON THE BOARD.</p>'}`;
}

async function fetchCity(turnstileToken) {
  const res = await fetch(`/api/rewind/${encodeURIComponent(login)}/${year}`, { headers: turnstileToken ? { 'x-turnstile-token': turnstileToken } : {} });
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  throw new LoadError(body.message || `The city server answered ${res.status}.`, body.error || 'http');
}

function turnstileChallenge() {
  return new Promise((resolve, reject) => {
    setLoader('Security check…', 30, 'CONFIRM YOU ARE HUMAN');
    const box = $('#loader-challenge');
    box.hidden = false;
    const render = () => window.turnstile.render(box, {
      sitekey: CONFIG.turnstileSiteKey,
      theme: 'dark',
      callback: token => { box.hidden = true; resolve(token); },
      'error-callback': () => reject(new LoadError('Security check failed. Reload to try again.', 'challenge'))
    });
    if (window.turnstile) return render();
    const script = Object.assign(document.createElement('script'), { src: 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', async: true });
    script.onload = render;
    script.onerror = () => reject(new LoadError('Could not load the security check.', 'challenge'));
    document.head.append(script);
  });
}

// Keeps the loader moving while the server queries GitHub; a fresh build takes a few seconds, a cached city returns before the first tick.
const BUILD_STEPS = ['QUERYING CONTRIBUTION GRAPH', 'COUNTING PULL REQUESTS AND REVIEWS', 'SAMPLING COMMIT HISTORY', 'SCANNING FOR AI FINGERPRINTS', 'ZONING TWELVE DISTRICTS', 'POURING FOUNDATIONS'];
function loaderTicker(from, to) {
  let pct = from, step = 0;
  const timer = setInterval(() => {
    pct += (to - pct) * 0.16;
    setLoader($('#loader-text').textContent, Math.round(pct), BUILD_STEPS[step++]);
  }, 900);
  return () => clearInterval(timer);
}

async function acquireData(configLoaded) {
  if (demo) {
    const res = await fetch(DEMO.url);
    if (!res.ok) throw new LoadError('The demo city failed to load.', 'http');
    return res.json();
  }
  const signedIn = params.has('claimed');
  setLoader(signedIn ? 'Building your verified city…' : 'Scanning GitHub…', 20, signedIn ? `SIGNED IN AS @${login.toUpperCase()} · TOKEN SEALED` : `PULLING @${login.toUpperCase()} · ${year}`);
  const stopTicker = loaderTicker(20, 58);
  try {
    return await fetchCity();
  } catch (error) {
    stopTicker();
    if (error.code !== 'challenge') throw error;
    await configLoaded;
    if (!CONFIG.turnstileSiteKey) throw error;
    return fetchCity(await turnstileChallenge());
  } finally {
    stopTicker();
  }
}

const MISSING_TITLES = { 'not-built': 'City not built yet', 'not-found': 'Player not found', org: 'That is an organization', 'opted-out': 'City removed', rate: 'Traffic jam', busy: 'Traffic jam', config: 'Sign in to continue', challenge: 'Security check', build: 'City build failed' };
const NOTICES = {
  deleted: 'Your Commit City was removed. Nobody can look it up anymore unless you sign in again.',
  denied: 'GitHub sign-in was cancelled.',
  state: 'That sign-in link expired. Please try again.',
  auth: 'GitHub sign-in failed. Please try again.',
  build: 'Signed in, but building your city failed. Please try again in a minute.',
  'login-unavailable': 'GitHub sign-in is not configured on this deployment.'
};

function toast(message, tone = 'info') {
  const el = $('#toast');
  el.textContent = message;
  el.dataset.tone = tone;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 7000);
}

function showMissing(error) {
  $('#loader').classList.add('done');
  $('#missing').hidden = false;
  $('#missing-tag').textContent = error?.code === 'not-built' ? '// UNDER CONSTRUCTION' : '// CONNECTION LOST';
  $('#missing-title').textContent = MISSING_TITLES[error?.code] || `Couldn't load @${login}`;
  $('#missing-text').textContent = error?.message || 'Something went wrong while pulling GitHub data.';
  mountForms($('#missing'), { prefill: login });
  $$('.hud-top, .hud-bottom, .stage').forEach(el => { el.hidden = true; });
}

/* ---------- Jack-in forms ---------- */
function mountForms(root, { prefill = demo ? '' : login } = {}) {
  root.querySelectorAll('[data-form-slot]').forEach(slot => {
    if (slot.firstElementChild) return;
    const form = $('#jack-form-tpl').content.firstElementChild.cloneNode(true);
    const select = form.querySelector('select');
    for (let y = THIS_YEAR; y >= THIS_YEAR - 3; y--) select.append(new Option(y === THIS_YEAR ? `${y} (so far)` : String(y), String(y)));
    select.value = String(Math.min(year, THIS_YEAR));
    form.handle.value = prefill;
    const loginLink = form.querySelector('[data-login-link]');
    const syncLogin = () => { loginLink.href = `/api/auth/login?year=${select.value}`; };
    syncLogin();
    select.addEventListener('change', syncLogin);
    form.querySelectorAll('[data-login]').forEach(el => { el.hidden = !CONFIG.githubLogin; });
    // Without anonymous builds, the handle box only opens cities their owners already built.
    form.querySelector('.jack-or span').textContent = CONFIG.anonymousBuilds ? 'or look up any public profile' : 'or visit a city someone already built';
    loginLink.classList.toggle('offline', !CONFIG.githubLogin);
    if (!CONFIG.githubLogin) loginLink.title = 'GitHub sign-in is not configured on this server yet (GITHUB_CLIENT_ID / GITHUB_CLIENT_SECRET).';
    form.addEventListener('submit', event => {
      event.preventDefault();
      const handle = form.handle.value.trim().replace(/^@/, '');
      if (!HANDLE_RE.test(handle)) {
        form.querySelector('.jack-error').textContent = 'Enter a valid GitHub handle: letters, numbers, and single hyphens.';
        form.handle.focus();
        return;
      }
      location.href = cityPath(handle, select.value);
    });
    slot.append(form);
  });
}

/* ---------- Derived stats ---------- */
function derive(d) {
  const cal = d.calendar;
  const max = Math.max(1, ...cal.map(c => c.count));
  const hours = d.commitSample.hours;
  const hourTotal = hours.reduce((a, b) => a + b, 0) || 1;
  const peakHour = hours.indexOf(Math.max(...hours));
  const dayShare = Math.round(hours.slice(9, 18).reduce((a, b) => a + b, 0) / hourTotal * 100);
  const nightShare = Math.round([22, 23, 0, 1, 2, 3, 4].reduce((a, h) => a + hours[h], 0) / hourTotal * 100);
  const wd = d.commitSample.weekdays;
  const peakWeekday = wd.indexOf(Math.max(...wd));
  const weekendShare = Math.round((wd[5] + wd[6]) / (wd.reduce((a, b) => a + b, 0) || 1) * 100);
  const langTotal = d.languages.reduce((a, [, n]) => a + n, 0) || 1;
  const languages = d.languages.map(([name, n]) => ({ name, pct: Math.round(n / langTotal * 100) }));
  const sample = d.ai.sampled || 1;
  const aiShare = d.ai.anyCommits / sample;
  const humanPct = Math.round((1 - aiShare) * 100);
  const prs = d.counts.prs || 0;
  const agentPrs = d.ai.agentPrs || 0;
  const agentPrShare = Math.round(agentPrs / ((prs + agentPrs) || 1) * 100);
  const peakMonth = d.monthly.indexOf(Math.max(...d.monthly));
  const topDays = [...cal].sort((a, b) => b.count - a.count).slice(0, 5);
  const busiestIndex = cal.findIndex(c => c.date === d.busiestDay?.date);
  const streakEnd = cal.findIndex(c => c.date === d.streak.longestEnd);
  const elapsedDays = cal.filter(c => c.date <= d.through).length;
  const extRepos = d.oss.externalRepos.length;
  const mergeRate = Math.round((d.counts.prsMerged || 0) / (prs || 1) * 100);
  const topMsg = d.commitSample.topMessages[0] || ['—', 0];
  const wanted = d.total >= 2500 ? 5 : d.total >= 1200 ? 4 : d.total >= 600 ? 3 : d.total >= 200 ? 2 : 1;
  // Snapshots built before schema 3 (and the bundled demo) don't have these; the UI hides what's missing.
  const founded = d.founded?.count ?? 0;
  let persona;
  if (agentPrShare >= 25) persona = { cls: 'Netrunner', title: 'The AI Squad Leader', text: `You don't just write code, you run a crew of agents. ${agentPrs} coding-agent PRs reported for duty, ${d.ai.agentPrsMerged} made it to main, and ${humanPct}% of your commits still carry no AI fingerprint.` };
  else if (nightShare >= 30) persona = { cls: 'Solo', title: 'The Midnight Operator', text: `${nightShare}% of your commits hit after 22:00. The city sleeps. You ship.` };
  else if (extRepos >= 5) persona = { cls: 'Nomad', title: 'The Open-Source Drifter', text: `You shipped into ${extRepos} repositories you don't own. No turf too far.` };
  else if (d.streak.longest >= 30) persona = { cls: 'Merc', title: 'The Relentless', text: `A ${d.streak.longest}-day streak. Nobody stops you.` };
  else if (founded >= 8) persona = { cls: 'Fixer', title: 'The City Planner', text: `You broke ground on ${founded} new repositories this year. Half this skyline has your name on the permit.` };
  else persona = { cls: 'Techie', title: 'The Builder', text: `${fmt(d.total)} contributions, one clean job at a time.` };
  return { max, peakHour, dayShare, nightShare, peakWeekday, weekendShare, languages, aiShare, humanPct, agentPrShare, peakMonth, topDays, busiestIndex, streakEnd, elapsedDays, extRepos, mergeRate, topMsg, persona, prs, agentPrs, wanted, founded };
}

/* ---------- Scene ---------- */
// The city sits on a 30-unit road grid: roads run along x ≡ 0 and z ≡ 15 (mod 30), so every block is centred on (15 + 30i, 30j).
// Each month is one block ("district") in a 4 × 3 grid, Jan–Apr nearest the entrance boulevard at +z. Inside a district the
// days form a calendar page: one column per week (Monday first), one row per weekday, with the weekend across a narrow street.
const BLOCK = 30;
const DISTRICT_X = [-45, -15, 15, 45];
const DISTRICT_Z = [30, 0, -30];
const CORE = { x: 60, z: 45 };
const PLAZA_Z = 135; // open, wet plaza between the districts and the entrance boulevard
const LOT_X = 3.4, LOT_Z = 3.0, WEEKEND_GAP = 2.2, TOWER_W = 2.4;
const districtCenter = m => ({ x: DISTRICT_X[m % 4], z: DISTRICT_Z[Math.floor(m / 4)] });
const FOG_COLOR = new THREE.Color('#0b0a16');
const FOG_DENSITY = 0.0068;
let renderer, composer, gradePass, scene, camera, controls, clock;
let towers, towerMat, cityMat, city, beam, skyMat, streetMat, rain, cars, carData = [], traffic, trafficData = [], lamps, lights = [], holos = [], beacons;
let webgl = true;
const cityFootprints = [];

const BUILDING_VERT = `
  attribute float aIndex; attribute float aDelay; attribute float aHeight; attribute float aSeed; attribute float aGlow; attribute float aWidth; attribute float aMark; attribute vec3 aColor;
  uniform float uRise, uMark;
  varying vec3 vColor; varying vec2 vUv; varying vec3 vN;
  varying float vH, vIndex, vHeight, vSeed, vGlow, vWidth, vFog, vMark;
  void main(){
    vUv = uv; vN = normal; vH = position.y; vIndex = aIndex; vColor = aColor; vHeight = aHeight; vSeed = aSeed; vGlow = aGlow; vWidth = aWidth; vMark = aMark;
    float r = clamp(uRise * 1.7 - aDelay, 0.0, 1.0);
    r = 1.0 - pow(1.0 - r, 3.0);
    vec3 p = position; p.y *= max(r, 0.002);
    // Marked lots (e.g. founded repos) rise to at least a mid-rise while highlighted, so quiet days still show.
    p.y *= mix(1.0, max(1.0, 10.0 / max(aHeight, 0.1)), aMark * uMark);
    vec4 mv = viewMatrix * modelMatrix * instanceMatrix * vec4(p, 1.0);
    vFog = -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;

const BUILDING_FRAG = `
  uniform float uTime, uDim, uFogDensity, uWindowScale, uNeon, uSignChance, uCols, uWinBright, uLit, uMark;
  uniform vec2 uRange; uniform vec3 uFogColor;
  varying vec3 vColor; varying vec2 vUv; varying vec3 vN;
  varying float vH, vIndex, vHeight, vSeed, vGlow, vWidth, vFog, vMark;
  float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  void main(){
    float top = step(0.5, vN.y);
    float side = 1.0 - top - step(vN.y, -0.5);
    float cols = max(2.0, floor(vWidth * uCols));
    float rows = max(1.0, floor(vHeight * uWindowScale));
    vec2 g = vec2(vUv.x * cols, vH * rows);
    vec2 cell = floor(g); vec2 f = fract(g);
    float win = step(0.2, f.x) * step(f.x, 0.8) * step(0.28, f.y) * step(f.y, 0.78);
    float face = floor(vN.x * 2.0 + vN.z * 3.0 + 3.0);
    float h = hash(cell + vec2(vSeed * 37.0 + face * 11.0, vSeed * 91.0));
    float lit = step(h, mix(0.05, uLit, vGlow)) * win * side;
    float flick = 0.8 + 0.2 * step(0.5, fract(uTime * 0.4 + h * 13.0));
    vec3 winCol = mix(vec3(1.0, 0.72, 0.35), vec3(0.45, 0.9, 1.0), step(0.72, fract(h * 7.0)));
    winCol = mix(winCol, vColor, step(0.93, fract(h * 3.0)));
    vec3 body = vec3(0.012, 0.016, 0.028) + vColor * 0.02;
    body *= 0.6 + 0.4 * vH;
    body += vColor * 0.07 * vGlow * uNeon;
    vec3 col = body + lit * winCol * uWinBright * flick;
    float ex = 1.0 - smoothstep(0.0, 0.04, min(vUv.x, 1.0 - vUv.x));
    float rim = smoothstep(1.0 - 0.22 / max(vHeight, 0.22), 1.0, vH);
    float te = 1.0 - smoothstep(0.0, 0.06, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
    float edge = side * max(ex * vGlow, rim) + top * te;
    col += vColor * edge * (0.4 + 2.4 * vGlow) * uNeon;
    float sign = side * step(1.0 - uSignChance, fract(vSeed * 13.7 + face * 0.31));
    float band = smoothstep(0.32, 0.36, vUv.x) * (1.0 - smoothstep(0.64, 0.68, vUv.x)) * step(0.35, vH) * step(vH, 0.72);
    float sflick = 0.55 + 0.45 * step(0.25, fract(uTime * 0.9 + vSeed * 5.0));
    col += vColor * sign * band * 2.2 * sflick;
    col += vColor * side * (1.0 - smoothstep(0.0, 1.2 / max(vHeight, 1.2), vH)) * 0.25;
    float inR = max(step(uRange.x - 0.5, vIndex) * step(vIndex, uRange.y + 0.5), vMark * uMark);
    vec3 hot = vec3(0.99, 0.93, 0.04);
    float pulse = 0.75 + 0.25 * sin(uTime * 5.0);
    vec3 hl = body + hot * (edge * 2.6 + lit * 1.4 + side * 0.08) * pulse + hot * top * 0.8;
    float roofGrid = step(0.82, max(fract(vUv.x * 4.0), fract(vUv.y * 4.0)));
    col += top * vColor * (0.12 + 0.55 * vGlow + roofGrid * 0.35 * vGlow) * uNeon;
    col = mix(col * (1.0 - uDim * 0.7), hl, inR);
    float fog = 1.0 - exp(-uFogDensity * uFogDensity * vFog * vFog);
    col = mix(col, uFogColor, clamp(fog, 0.0, 1.0));
    gl_FragColor = vec4(col, 1.0);
  }`;

function buildingMaterial(opts) {
  return new THREE.ShaderMaterial({
    vertexShader: BUILDING_VERT,
    fragmentShader: BUILDING_FRAG,
    uniforms: {
      uTime: { value: 0 }, uRise: { value: opts.rise }, uDim: { value: 0 }, uMark: { value: 0 }, uRange: { value: new THREE.Vector2(-10, -10) },
      uFogDensity: { value: FOG_DENSITY }, uFogColor: { value: FOG_COLOR }, uWindowScale: { value: opts.windowScale }, uNeon: { value: opts.neon }, uSignChance: { value: opts.signChance }, uCols: { value: opts.cols }, uWinBright: { value: opts.winBright }, uLit: { value: opts.lit ?? 0.62 }
    }
  });
}

function setInstancedAttrs(geo, attrs) {
  Object.entries(attrs).forEach(([name, [arr, size]]) => geo.setAttribute(name, new THREE.InstancedBufferAttribute(arr, size)));
}

function rand(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

function towerColor(t) {
  if (t < 0.22) return new THREE.Color(PALETTE.m);
  if (t < 0.45) return new THREE.Color(PALETTE.r);
  if (t < 0.75) return new THREE.Color(PALETTE.c);
  return new THREE.Color(PALETTE.y);
}

function lotPosition(dateStr) {
  const date = new Date(`${dateStr}T00:00:00Z`);
  const month = date.getUTCMonth();
  const firstDow = (new Date(Date.UTC(date.getUTCFullYear(), month, 1)).getUTCDay() + 6) % 7;
  const dow = (date.getUTCDay() + 6) % 7;
  const week = Math.floor((date.getUTCDate() - 1 + firstDow) / 7);
  const { x, z } = districtCenter(month);
  const doy = Math.round((date - Date.UTC(date.getUTCFullYear(), 0, 1)) / 864e5);
  return { x: x + (week - 2.5) * LOT_X, z: z + dow * LOT_Z + (dow >= 5 ? WEEKEND_GAP : 0) - (6 * LOT_Z + WEEKEND_GAP) / 2, month, doy };
}

function holoTexture(title, sub, accent, label) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const x = c.getContext('2d');
  const cut = 40;
  x.beginPath();
  x.moveTo(0, 0); x.lineTo(1024 - cut, 0); x.lineTo(1024, cut); x.lineTo(1024, 512); x.lineTo(cut, 512); x.lineTo(0, 512 - cut); x.closePath();
  x.fillStyle = 'rgba(2, 10, 20, 0.55)';
  x.fill();
  x.lineWidth = 10;
  x.strokeStyle = accent;
  x.stroke();
  x.fillStyle = accent;
  x.fillRect(0, 0, 300, 56);
  x.fillStyle = '#000';
  x.font = '700 34px Rajdhani, sans-serif';
  x.fillText(label, 22, 40);
  x.fillStyle = accent;
  let size = 170;
  x.font = `${size}px Anton, Impact, sans-serif`;
  while (x.measureText(title).width > 920 && size > 50) { size -= 6; x.font = `${size}px Anton, Impact, sans-serif`; }
  x.fillText(title, 48, 120 + size * 0.95);
  x.font = '46px "Share Tech Mono", monospace';
  x.fillStyle = '#ffffff';
  x.fillText(sub, 52, 456);
  for (let y = 0; y < 512; y += 6) { x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(0, y, 1024, 2); }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function signTexture(title, value, accent) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = 'rgba(2, 8, 16, 0.6)';
  x.fillRect(0, 0, 512, 128);
  x.lineWidth = 8;
  x.strokeStyle = accent;
  x.strokeRect(4, 4, 504, 120);
  x.fillStyle = accent;
  x.font = '84px Anton, Impact, sans-serif';
  x.fillText(title, 26, 102);
  x.fillStyle = '#ffffff';
  x.font = '44px "Share Tech Mono", monospace';
  x.textAlign = 'right';
  x.fillText(value, 486, 92);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function addRepoHolos(d) {
  holos.filter(h => h.userData.repo).forEach(h => { scene.remove(h); h.material.map.dispose(); h.material.dispose(); h.geometry.dispose(); });
  holos = holos.filter(h => !h.userData.repo);
  const repos = d.commitSample.topRepos.slice(0, 5);
  // Above the district avenues, inside the city, so the wet plaza reflects them with nothing in the way.
  const holoSpots = [[-30, 34, -15], [30, 38, -15], [-60, 28, 15], [60, 30, 15], [0, 44, -45]];
  const accents = [PALETTE.y, PALETTE.c, PALETTE.m, PALETTE.r, PALETTE.c];
  repos.forEach(([repo, count], i) => {
    const name = repo.split('/')[0].toLowerCase() === d.user.login.toLowerCase() ? repo.split('/')[1] : repo;
    const tex = holoTexture(name.toUpperCase(), `${count} COMMITS // ${d.year}`, accents[i], i === 0 ? 'TOP REPO' : `REPO 0${i + 1}`);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(26, 13), mat);
    mesh.position.set(...holoSpots[i]);
    mesh.userData.phase = Math.random() * 10;
    mesh.userData.repo = true;
    holos.push(mesh);
    scene.add(mesh);
  });
}

function buildScene(d, s) {
  const canvas = $('#scene');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.5 : 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(FOG_COLOR, FOG_DENSITY);
  camera = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.1, 2400);
  clock = new THREE.Clock();

  // Smog sky
  skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uTime: { value: 0 } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vDir; uniform float uTime;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      float fbm(vec2 p){ float v = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
      void main(){
        float h = vDir.y;
        float ang = atan(vDir.x, vDir.z);
        vec3 top = vec3(0.008, 0.01, 0.022);
        vec3 glowA = vec3(0.55, 0.08, 0.22);
        vec3 glowB = vec3(0.04, 0.32, 0.42);
        vec3 glowC = vec3(0.6, 0.28, 0.05);
        float m = 0.5 + 0.5 * sin(ang * 1.3 + 0.6);
        vec3 horizon = mix(glowA, glowB, m);
        horizon = mix(horizon, glowC, smoothstep(0.75, 1.0, 0.5 + 0.5 * sin(ang * 2.1 - 1.4)) * 0.6);
        vec3 col = mix(horizon * 0.8, top, smoothstep(0.0, 0.42, h));
        vec2 cp = vDir.xz / (h + 0.18) * 1.6 + vec2(uTime * 0.012, uTime * 0.004);
        float cl = fbm(cp) * smoothstep(0.02, 0.2, h) * (1.0 - smoothstep(0.35, 0.85, h));
        col += horizon * cl * 0.55;
        float star = step(0.998, hash(floor(vDir.xz * 600.0 + vDir.y * 300.0))) * smoothstep(0.35, 0.7, h);
        col += vec3(star) * 0.6;
        if (h < 0.0) col = horizon * 0.25;
        gl_FragColor = vec4(col, 1.0);
      }`
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(1200, 48, 24), skyMat));

  // Wet street: mirror + asphalt overlay with puddles
  const mirror = new Reflector(new THREE.PlaneGeometry(1600, 1600), {
    textureWidth: Math.floor(innerWidth * (mobile ? 0.4 : 0.6)), textureHeight: Math.floor(innerHeight * (mobile ? 0.4 : 0.6)), color: 0x6b7385, clipBias: 0.003
  });
  mirror.rotation.x = -Math.PI / 2;
  scene.add(mirror);
  streetMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: false,
    uniforms: { uTime: { value: 0 }, uFogColor: { value: FOG_COLOR }, uFogDensity: { value: FOG_DENSITY } },
    vertexShader: 'varying vec3 vW; varying float vFog; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; vec4 mv = viewMatrix * w; vFog = -mv.z; gl_Position = projectionMatrix * mv; }',
    fragmentShader: `varying vec3 vW; varying float vFog; uniform float uTime; uniform vec3 uFogColor; uniform float uFogDensity;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec2 p = vW.xz;
        float n = noise(p * 0.06) * 0.6 + noise(p * 0.3) * 0.3 + noise(p * 1.5) * 0.1;
        float puddle = smoothstep(0.38, 0.56, n);
        float alpha = mix(0.8, 0.12, puddle);
        vec3 col = vec3(0.01, 0.012, 0.018) * (0.7 + 0.6 * noise(p * 4.0));
        // The entrance plaza is a pedestrian square of rain-soaked stone, almost a mirror for the neon and billboards.
        bool plaza = abs(p.x) < ${CORE.x}.0 && p.y > ${(CORE.z + 2.5).toFixed(1)} && p.y < ${PLAZA_Z}.0;
        // Distance to the nearest road along z (x ≡ 0) and along x (z ≡ 15); the entrance boulevard (x = 0, z > ${PLAZA_Z}) is wider.
        float halfX = (p.y > ${PLAZA_Z}.0 && abs(p.x) < 9.0) ? 7.0 : 2.5;
        float dx = abs(mod(p.x + ${BLOCK / 2}.0, ${BLOCK}.0) - ${BLOCK / 2}.0);
        float dz = abs(mod(p.y, ${BLOCK}.0) - ${BLOCK / 2}.0);
        bool onX = dx < halfX, onZ = dz < 2.5;
        vec3 paint = vec3(0.95, 0.85, 0.3);
        if (plaza) {
          float wet = max(puddle, 0.55);
          vec2 t = abs(fract(p / 6.0 - 0.5) - 0.5) * 6.0;
          float seam = 1.0 - smoothstep(0.03, 0.09, min(t.x, t.y));
          float edge = 1.0 - smoothstep(0.05, 0.25, abs(abs(p.x) - ${CORE.x - 1}.0));
          alpha = mix(0.6, 0.05, wet);
          col = vec3(0.008, 0.01, 0.016) + vec3(0.0, 0.35, 0.45) * seam * 0.12 * (1.0 - wet) + vec3(0.99, 0.93, 0.04) * edge * 0.4;
        } else if (onX && !onZ) {
          float center = halfX > 3.0 ? 1.0 - smoothstep(0.06, 0.12, abs(dx - 0.18)) : (1.0 - smoothstep(0.06, 0.14, dx)) * step(0.5, fract(p.y * 0.12));
          float lanes = halfX > 3.0 ? (1.0 - smoothstep(0.05, 0.1, abs(dx - 3.5))) * step(0.5, fract(p.y * 0.1)) : 0.0;
          float zebra = step(2.7, dz) * step(dz, 4.3) * step(0.5, fract(p.x * 1.1));
          col += paint * center * 0.4 + vec3(0.8) * (lanes * 0.25 + zebra * 0.16 * (1.0 - puddle));
        } else if (onZ && !onX) {
          float center = (1.0 - smoothstep(0.06, 0.14, dz)) * step(0.5, fract(p.x * 0.12));
          float zebra = step(halfX + 0.2, dx) * step(dx, halfX + 1.8) * step(0.5, fract(p.y * 1.1));
          col += paint * center * 0.4 + vec3(0.8) * zebra * 0.16 * (1.0 - puddle);
        } else if (!onX && !onZ && abs(p.x) < ${CORE.x}.0 && p.y > -${CORE.z}.0 && p.y < ${PLAZA_Z}.0) {
          // Districts and the entrance plaza: paved, with neon curbs. Each district's lots are outlined in yellow.
          vec2 t = abs(fract(p / 1.5 - 0.5) - 0.5) * 1.5;
          float tile = 1.0 - smoothstep(0.02, 0.06, min(t.x, t.y));
          float curb = 1.0 - smoothstep(0.04, 0.16, min(dx - halfX, dz - 2.5));
          col += vec3(0.0, 0.5, 0.6) * (tile * 0.16 * (1.0 - puddle) + curb * 0.5) + vec3(0.02, 0.025, 0.05);
          if (p.y < ${CORE.z}.0) {
            vec2 l = vec2(mod(p.x, ${BLOCK}.0), mod(p.y + ${BLOCK / 2}.0, ${BLOCK}.0)) - ${BLOCK / 2}.0;
            float border = 1.0 - smoothstep(0.05, 0.2, abs(max(abs(l.x) - 10.4, abs(l.y) - 12.0)));
            col += vec3(0.99, 0.93, 0.04) * border * 0.55;
          }
        }
        float fog = 1.0 - exp(-uFogDensity * uFogDensity * vFog * vFog);
        col = mix(col, uFogColor, clamp(fog, 0.0, 1.0));
        alpha = mix(alpha, 1.0, clamp(fog, 0.0, 1.0));
        gl_FragColor = vec4(col, alpha);
      }`
  });
  const street = new THREE.Mesh(new THREE.PlaneGeometry(1600, 1600), streetMat);
  street.rotation.x = -Math.PI / 2;
  street.position.y = 0.02;
  scene.add(street);

  // Background megacity
  const r = rand(0xC0FFEE);
  const cityCount = mobile ? 520 : 950;
  const cGeo = new THREE.BoxGeometry(1, 1, 1);
  cGeo.translate(0, 0.5, 0);
  const cAttr = { aIndex: new Float32Array(cityCount).fill(-100), aDelay: new Float32Array(cityCount), aHeight: new Float32Array(cityCount), aSeed: new Float32Array(cityCount), aGlow: new Float32Array(cityCount), aWidth: new Float32Array(cityCount), aMark: new Float32Array(cityCount), aColor: new Float32Array(cityCount * 3) };
  cityMat = buildingMaterial({ rise: 1, windowScale: 0.42, neon: 0.55, signChance: 0.2, cols: 1.1, winBright: 0.75 });
  city = new THREE.InstancedMesh(cGeo, cityMat, cityCount);
  const m = new THREE.Matrix4();
  const palette = [PALETTE.c, PALETTE.m, PALETTE.r, PALETTE.y, PALETTE.c, PALETTE.m];
  let placed = 0;
  // Distance from a block centre: blocks are centred on x ≡ 15 and z ≡ 0 (mod 30), with 5-unit roads between them.
  const g = (v, s2) => Math.abs(((v % s2) + s2) % s2 - s2 / 2);
  while (placed < cityCount) {
    const px = (r() - 0.5) * 760, pz = (r() - 0.5) * 760 - 60;
    const w = 4 + r() * 7, dpt = 4 + r() * 7;
    if (Math.abs(px) < CORE.x && pz > -CORE.z && pz < PLAZA_Z) continue;
    if (pz >= PLAZA_Z && Math.abs(px) - w / 2 < 7) continue;
    if (g(px, BLOCK) + w / 2 > 12.5 || g(pz + BLOCK / 2, BLOCK) + dpt / 2 > 12.5) continue;
    const dist = Math.hypot(px, pz);
    const hgt = 10 + Math.min(1, Math.max(0, dist - 70) / 240) * 80 + Math.pow(r(), 2.5) * 100 * Math.min(1, dist / 160);
    m.compose(new THREE.Vector3(px, 0, pz), new THREE.Quaternion(), new THREE.Vector3(w, hgt, dpt));
    city.setMatrixAt(placed, m);
    cAttr.aHeight[placed] = hgt;
    cAttr.aSeed[placed] = r();
    cAttr.aGlow[placed] = 0.08 + r() * 0.3;
    cAttr.aWidth[placed] = (w + dpt) / 2;
    new THREE.Color(palette[Math.floor(r() * palette.length)]).toArray(cAttr.aColor, placed * 3);
    cityFootprints.push([px, pz, w, dpt, hgt]);
    placed++;
  }
  setInstancedAttrs(cGeo, { aIndex: [cAttr.aIndex, 1], aDelay: [cAttr.aDelay, 1], aHeight: [cAttr.aHeight, 1], aSeed: [cAttr.aSeed, 1], aGlow: [cAttr.aGlow, 1], aWidth: [cAttr.aWidth, 1], aMark: [cAttr.aMark, 1], aColor: [cAttr.aColor, 3] });
  city.computeBoundingSphere();
  scene.add(city);

  // Contribution skyline: one tower per day, laid out in month districts
  const cal = d.calendar;
  const tGeo = new THREE.BoxGeometry(TOWER_W, 1, TOWER_W);
  tGeo.translate(0, 0.5, 0);
  const n = cal.length;
  const tAttr = { aIndex: new Float32Array(n), aDelay: new Float32Array(n), aHeight: new Float32Array(n), aSeed: new Float32Array(n), aGlow: new Float32Array(n), aWidth: new Float32Array(n).fill(TOWER_W), aMark: new Float32Array(n), aColor: new Float32Array(n * 3) };
  // Days a public repo was founded light up in the New Construction mission.
  const foundedDays = new Set((d.founded?.repos || []).map(r => r.date));
  // Wider towers seen up close: fewer, dimmer lit windows so street-level shots don't bloom out.
  towerMat = buildingMaterial({ rise: reduced ? 1 : 0, windowScale: 2.4, neon: 1.0, signChance: 0.1, cols: 2.6, winBright: 0.85, lit: 0.4 });
  towers = new THREE.InstancedMesh(tGeo, towerMat, n);
  const positions = [];
  cal.forEach((c, i) => {
    const { x, z, doy, month } = lotPosition(c.date);
    const t = c.count / s.max;
    const h = c.count === 0 ? 0.12 : 1 + Math.pow(t, 0.72) * 46;
    m.compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion(), new THREE.Vector3(1, h, 1));
    towers.setMatrixAt(i, m);
    tAttr.aIndex[i] = i;
    tAttr.aDelay[i] = doy / 366 * 0.7;
    tAttr.aHeight[i] = h;
    tAttr.aSeed[i] = (i * 0.618) % 1;
    tAttr.aGlow[i] = c.count === 0 ? 0 : 0.25 + Math.pow(t, 0.6) * 0.75;
    const col = c.count === 0 ? new THREE.Color('#1b2233') : towerColor(t);
    if (c.date > d.through) col.set('#0c0f18');
    col.toArray(tAttr.aColor, i * 3);
    tAttr.aMark[i] = foundedDays.has(c.date) ? 1 : 0;
    positions.push({ x, z, h, t, month });
  });
  setInstancedAttrs(tGeo, { aIndex: [tAttr.aIndex, 1], aDelay: [tAttr.aDelay, 1], aHeight: [tAttr.aHeight, 1], aSeed: [tAttr.aSeed, 1], aGlow: [tAttr.aGlow, 1], aWidth: [tAttr.aWidth, 1], aMark: [tAttr.aMark, 1], aColor: [tAttr.aColor, 3] });
  towers.computeBoundingSphere();
  towers.userData.positions = positions;
  scene.add(towers);

  // Rooftop beacons
  const tops = [...positions].sort((a, b) => b.h - a.h).slice(0, 40).map(p => [p.x, p.h + 0.4, p.z]);
  cityFootprints.filter(f => f[4] > 70).slice(0, 160).forEach(f => tops.push([f[0], f[4] + 1, f[1]]));
  const bGeo = new THREE.BufferGeometry();
  bGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(tops.flat()), 3));
  bGeo.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(tops.map(() => Math.random())), 1));
  beacons = new THREE.Points(bGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: { value: 0 } },
    vertexShader: 'attribute float aPhase; uniform float uTime; varying float vA; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vA = step(0.55, fract(uTime * 0.6 + aPhase)); gl_PointSize = 34.0 * (60.0 / -mv.z); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d) * vA; gl_FragColor = vec4(vec3(1.0, 0.05, 0.15) * 3.0 * a, a); }'
  }));
  scene.add(beacons);

  // Streetlights on the district sidewalks, through the plaza and down the entrance boulevard
  const roadDist = (x, z) => Math.min(BLOCK / 2 - g(x, BLOCK), BLOCK / 2 - g(z + BLOCK / 2, BLOCK));
  const lampSpots = [];
  const lampAt = (x, z, warm) => {
    if (Math.abs(x) < CORE.x && z > -CORE.z && z < CORE.z + 4 && roadDist(x, z) > 2.5) lampSpots.push([x, 5.5, z, warm]);
  };
  for (let x = -CORE.x; x <= CORE.x; x += BLOCK) for (let z = -CORE.z; z <= CORE.z; z += 7.5) { lampAt(x - 3.2, z, 1); lampAt(x + 3.2, z, 1); }
  for (let z = -CORE.z; z <= CORE.z; z += BLOCK) for (let x = -CORE.x; x <= CORE.x; x += 7.5) { lampAt(x, z - 3.2, 0); lampAt(x, z + 3.2, 0); }
  for (let z = PLAZA_Z; z <= 230; z += 9) lampSpots.push([-7.6, 5.5, z, 1], [7.6, 5.5, z, 1]);
  const lGeo = new THREE.BufferGeometry();
  lGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(lampSpots.flatMap(l => l.slice(0, 3))), 3));
  lGeo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(lampSpots.flatMap(l => (l[3] ? [1, 0.72, 0.4] : [0.45, 0.9, 1]))), 3));
  lamps = new THREE.Points(lGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'attribute vec3 aColor; varying vec3 vC; void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vC = aColor; gl_PointSize = min(48.0, 18.0 * (60.0 / -mv.z)); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d); a *= a; gl_FragColor = vec4(vC * 1.5 * a, a); }'
  }));
  scene.add(lamps);

  // District signs: each month's block carries its name and total in neon
  d.monthly.forEach((total, month) => {
    const { x, z } = districtCenter(month);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(6.4, 1.6),
      new THREE.MeshBasicMaterial({ map: signTexture(MONTHS[month].toUpperCase(), fmt(total), [PALETTE.c, PALETTE.m, PALETTE.y, PALETTE.r][month % 4]), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide })
    );
    sign.position.set(x - 6.6, 7.5, z + 12.2);
    scene.add(sign);
  });

  // Street traffic: head- and taillights driving on the right along the road grid
  const trafficCount = mobile ? 70 : 160;
  traffic = new THREE.InstancedMesh(new THREE.BoxGeometry(0.9, 0.32, 1.9), new THREE.MeshBasicMaterial({ toneMapped: false }), trafficCount);
  traffic.frustumCulled = false;
  const tr = rand(7);
  for (let i = 0; i < trafficCount; i++) {
    const alongZ = tr() < 0.55;
    const dir = tr() < 0.5 ? 1 : -1;
    const road = (Math.floor(tr() * 13) - 6) * BLOCK + (alongZ ? 0 : BLOCK / 2);
    const lane = alongZ && road === 0 ? 4 : 1.2;
    trafficData.push({ alongZ, dir, line: road + dir * (alongZ ? -lane : lane), speed: 8 + tr() * 10, offset: tr() * 360 });
    traffic.setColorAt(i, dir > 0 ? new THREE.Color(3.2, 2.9, 2.4) : new THREE.Color(3.4, 0.12, 0.22));
  }
  scene.add(traffic);

  // Holographic billboards
  addRepoHolos(d);
  const mainTex = holoTexture(`@${d.user.login.toUpperCase()}`, `${fmt(d.total)} CONTRIBUTIONS // ${d.year}`, PALETTE.y, 'COMMIT CITY');
  const main = new THREE.Mesh(new THREE.PlaneGeometry(52, 26), new THREE.MeshBasicMaterial({ map: mainTex, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false }));
  main.position.set(0, 66, -150);
  main.userData.phase = 0;
  main.userData.fixed = true;
  holos.push(main);
  scene.add(main);

  // Focus beam
  beam = new THREE.Mesh(
    new THREE.CylinderGeometry(1.1, 1.1, 320, 32, 1, true),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uOpacity: { value: 0 }, uTime: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec2 vUv; uniform float uOpacity; uniform float uTime; void main(){ float a = pow(clamp(1.0 - vUv.y, 0.0, 1.0), 2.2) * uOpacity * (0.75 + 0.25 * sin(uTime * 8.0 + vUv.y * 60.0)); gl_FragColor = vec4(vec3(0.99, 0.93, 0.04) * a * 1.6, a); }'
    })
  );
  beam.position.y = 160;
  scene.add(beam);

  // Searchlights
  const coneGeo = new THREE.ConeGeometry(16, 220, 32, 1, true);
  coneGeo.translate(0, -110, 0);
  coneGeo.rotateX(Math.PI);
  const coneMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
    vertexShader: 'varying float vY; void main(){ vY = position.y / 220.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'varying float vY; void main(){ float a = (1.0 - vY) * 0.09; gl_FragColor = vec4(vec3(0.6, 0.85, 1.0) * a, a); }'
  });
  [[-150, -190], [160, -170], [-210, 40], [220, 60]].forEach(([x, z], i) => {
    const l = new THREE.Mesh(coneGeo, coneMat);
    l.position.set(x, 0, z);
    l.userData.phase = i * 1.7;
    lights.push(l);
    scene.add(l);
  });

  // Flying traffic
  const carCount = mobile ? 40 : 80;
  cars = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 0.4, 0.7), new THREE.MeshBasicMaterial({ toneMapped: false }), carCount);
  const cr = rand(42);
  for (let i = 0; i < carCount; i++) {
    const lane = Math.floor(cr() * 4);
    carData.push({ rx: 70 + lane * 40 + cr() * 20, rz: 60 + lane * 35 + cr() * 20, y: 18 + lane * 9 + cr() * 4, speed: (0.04 + cr() * 0.05) * (lane % 2 ? -1 : 1), phase: cr() * Math.PI * 2, cz: 0 });
    cars.setColorAt(i, cr() > 0.5 ? new THREE.Color(4, 3.6, 3) : new THREE.Color(4, 0.2, 0.4));
  }
  scene.add(cars);

  // Rain
  const drops = mobile ? 4000 : 9000;
  const rp = new Float32Array(drops * 6);
  const re = new Float32Array(drops * 2);
  for (let i = 0; i < drops; i++) {
    const x = (Math.random() - 0.5) * 220, y = Math.random() * 110, z = (Math.random() - 0.5) * 220;
    rp.set([x, y, z, x, y, z], i * 6);
    re.set([0, 1], i * 2);
  }
  const rGeo = new THREE.BufferGeometry();
  rGeo.setAttribute('position', new THREE.BufferAttribute(rp, 3));
  rGeo.setAttribute('aEnd', new THREE.BufferAttribute(re, 1));
  rain = new THREE.LineSegments(rGeo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() } },
    vertexShader: `attribute float aEnd; uniform float uTime; uniform vec3 uCenter; varying float vA;
      void main(){ vec3 p = position; p.y = mod(p.y - uTime * 46.0, 110.0); p.x += aEnd * 0.25; p.y += aEnd * 1.6; p.xz += uCenter.xz;
        vA = aEnd; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
    fragmentShader: 'varying float vA; void main(){ float a = 0.22 * vA; gl_FragColor = vec4(vec3(0.6, 0.8, 1.0) * a, a); }'
  }));
  rain.frustumCulled = false;
  scene.add(rain);

  // Post-processing
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.8, 0.5, 0.42));
  gradePass = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uGlitch: { value: 0 }, uGrain: { value: 1 }, uRes: { value: new THREE.Vector2(innerWidth, innerHeight) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime; uniform float uGlitch; uniform float uGrain; uniform vec2 uRes; varying vec2 vUv;
      float h1(float n){ return fract(sin(n) * 43758.5453); }
      void main(){
        vec2 uv = vUv;
        float g = uGlitch;
        float block = floor(uv.y * 28.0) + floor(uTime * 24.0) * 7.0;
        if (h1(block) < g * 0.45) uv.x += (h1(block + 3.1) - 0.5) * 0.14 * g;
        vec2 dir = uv - 0.5;
        float ca = 0.0016 + g * 0.02;
        vec3 col;
        col.r = texture2D(tDiffuse, uv + dir * ca).r;
        col.g = texture2D(tDiffuse, uv).g;
        col.b = texture2D(tDiffuse, uv - dir * ca).b;
        float l = dot(col, vec3(0.299, 0.587, 0.114));
        col = mix(col, col * vec3(0.8, 1.05, 1.18), (1.0 - smoothstep(0.0, 0.35, l)) * 0.6);
        col = mix(col, col * vec3(1.12, 1.04, 0.86), smoothstep(0.5, 1.2, l) * 0.4);
        float n = fract(sin(dot(vUv * uRes + uTime * 61.0, vec2(12.9898, 78.233))) * 43758.5453);
        col += (n - 0.5) * 0.022 * uGrain;
        col *= 1.0 - dot(dir, dir) * 1.1;
        gl_FragColor = vec4(col, 1.0);
      }`
  });
  composer.addPass(gradePass);
  composer.addPass(new OutputPass());

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.maxPolarAngle = Math.PI * 0.485;
  controls.minDistance = 8;
  controls.maxDistance = 260;
  controls.enabled = false;

  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    composer.setSize(innerWidth, innerHeight);
    gradePass.uniforms.uRes.value.set(innerWidth, innerHeight);
    if (state.chapter && !state.exploring) { state.shot = state.chapter.shot(); flyTo(state.shot); }
  });
}

/* ---------- Camera ---------- */
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const cam = { fromPos: v3(0, 8, 90), fromTgt: v3(0, 4, -40), toPos: v3(0, 8, 90), toTgt: v3(0, 4, -40), t: 1, dur: 2.6, target: v3(0, 4, -40) };
const narrow = () => innerWidth / innerHeight < 1.15;
const towerAt = i => { const p = towers?.userData.positions[i]; return p ? v3(p.x, p.h, p.z) : v3(0, 0, 0); };
const monthAt = i => towers?.userData.positions[i]?.month ?? 0;

function flyTo(shot) {
  if (!webgl) return;
  cam.fromPos.copy(camera.position);
  cam.fromTgt.copy(cam.target);
  cam.toPos.copy(shot.pos);
  cam.toTgt.copy(shot.target);
  cam.drift = shot.drift ?? 1;
  cam.orbit = shot.orbit || false;
  cam.dolly = shot.dolly || null;
  // Long moves arc up over the rooftops instead of cutting through towers.
  cam.lift = shot.lift ?? Math.min(36, Math.max(0, cam.fromPos.distanceTo(cam.toPos) - 20) * 0.3);
  cam.idle = 0;
  cam.t = reduced ? 1 : 0;
  if (reduced) { camera.position.copy(shot.pos); cam.target.copy(shot.target); camera.lookAt(cam.target); }
}

/* ---------- Chapters ---------- */
let D, S, CHAPTERS = [];
const state = { index: 0, playing: false, elapsed: 0, chapter: null, shot: null, exploring: false, glitch: 0 };
const CHAPTER_MS = MISSION_BARS * BAR_SECONDS * 1000; // one mission = 3 bars of the soundtrack

function monthBars() {
  const max = Math.max(...D.monthly);
  return `<div class="mini-bars">${D.monthly.map((v, i) => `<div class="${i === S.peakMonth ? 'top' : ''}"><i style="--h:${Math.max(3, v / max * 100)}%;--i:${i}" title="${MONTHS[i]}: ${v}"></i><span>${MONTHS[i][0]}</span></div>`).join('')}</div>`;
}

function hourClock() {
  const h = D.commitSample.hours;
  const max = Math.max(...h);
  const bars = h.map((v, i) => {
    const a = (i / 24) * Math.PI * 2 - Math.PI / 2;
    const r0 = 54, r1 = 54 + (v / max) * 62;
    const c = i === S.peakHour ? PALETTE.y : (i >= 22 || i < 5 ? PALETTE.m : PALETTE.c);
    return `<line x1="${125 + Math.cos(a) * r0}" y1="${125 + Math.sin(a) * r0}" x2="${125 + Math.cos(a) * r1}" y2="${125 + Math.sin(a) * r1}" stroke="${c}" stroke-width="7" opacity="${0.4 + v / max * 0.6}"/>`;
  }).join('');
  const labels = [0, 6, 12, 18].map(i => {
    const a = (i / 24) * Math.PI * 2 - Math.PI / 2;
    return `<text x="${125 + Math.cos(a) * 40}" y="${129 + Math.sin(a) * 40}" text-anchor="middle" fill="#8b9bb0" font-size="11" font-family="Share Tech Mono">${String(i).padStart(2, '0')}</text>`;
  }).join('');
  return `<svg class="clock" viewBox="0 0 250 250" role="img" aria-label="Commits by hour, peak at ${S.peakHour}:00"><polygon points="125,73 170,99 170,151 125,177 80,151 80,99" fill="none" stroke="rgba(252,238,10,.25)"/>${bars}${labels}<text x="125" y="128" text-anchor="middle" fill="#fcee0a" font-size="30" font-family="Anton">${String(S.peakHour).padStart(2, '0')}:00</text><text x="125" y="146" text-anchor="middle" fill="#8b9bb0" font-size="10" font-family="Share Tech Mono">PEAK HOUR</text></svg>`;
}

function weekdayStrip() {
  const wd = D.commitSample.weekdays;
  const max = Math.max(...wd);
  return `<div class="weekdays">${wd.map((v, i) => `<div class="${i === S.peakWeekday ? 'top' : ''}"><i style="--a:${(0.08 + v / max * 0.6).toFixed(2)}"></i>${WEEKDAYS[i]}</div>`).join('')}</div>`;
}

function weaponWheel() {
  const langs = S.languages.slice(0, 6);
  const n = langs.length;
  const cx = 140, cy = 140, r0 = 62, r1 = 128;
  const segs = langs.map((l, i) => {
    const a0 = (i / n) * Math.PI * 2 - Math.PI / 2 + 0.03;
    const a1 = ((i + 1) / n) * Math.PI * 2 - Math.PI / 2 - 0.03;
    const p = (a, r) => `${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`;
    const path = `M${p(a0, r0)} L${p(a0, r1)} A${r1},${r1} 0 0 1 ${p(a1, r1)} L${p(a1, r0)} A${r0},${r0} 0 0 0 ${p(a0, r0)}Z`;
    const am = (a0 + a1) / 2;
    const [tx, ty] = [cx + Math.cos(am) * 95, cy + Math.sin(am) * 95];
    const sel = i === 0;
    return `<path d="${path}" fill="${sel ? PALETTE.y : 'rgba(255,255,255,.06)'}" stroke="${sel ? PALETTE.y : 'rgba(2,215,242,.4)'}" stroke-width="1.5"/>
      <text x="${tx}" y="${ty - 2}" text-anchor="middle" font-size="12" fill="${sel ? '#000' : '#e9f1f7'}">${esc(l.name.length > 11 ? `${l.name.slice(0, 10)}…` : l.name).toUpperCase()}</text>
      <text x="${tx}" y="${ty + 15}" text-anchor="middle" font-size="15" fill="${sel ? '#000' : PALETTE.c}" font-family="Anton">${l.pct}%</text>`;
  }).join('');
  return `<svg class="wheel" viewBox="0 0 280 280" role="img" aria-label="Language loadout: ${langs.map(l => `${l.name} ${l.pct}%`).join(', ')}">${segs}<circle cx="140" cy="140" r="54" fill="rgba(0,0,0,.6)" stroke="rgba(252,238,10,.4)"/><text x="140" y="134" text-anchor="middle" font-size="11" fill="#8b9bb0">PRIMARY</text><text x="140" y="156" text-anchor="middle" font-size="17" fill="#fcee0a" font-family="Anton">${esc((langs[0]?.name || '').toUpperCase().slice(0, 11))}</text></svg>`;
}

function breachGrid() {
  const cells = 60;
  const aiCells = S.aiShare > 0 ? Math.max(1, Math.round(cells * S.aiShare)) : 0;
  const r = rand(D.user.login.length * 7919 + 13);
  const codes = ['1C', 'BD', '55', 'E9', '7A', 'FF', '3E', 'C4'];
  const picks = new Set();
  while (picks.size < aiCells) picks.add(Math.floor(r() * cells));
  return `<div class="breach" aria-hidden="true">${Array.from({ length: cells }, (_, i) => `<span class="${picks.has(i) ? 'ai' : ''}" style="--i:${i % 9}">${codes[Math.floor(r() * codes.length)]}</span>`).join('')}</div>`;
}

function buildChapters() {
  const u = D.user;
  const through = new Date(`${D.through}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const period = D.partialYear ? `${D.year} so far · through ${through}` : `${D.year}`;
  const busiest = D.busiestDay;
  const busiestDate = busiest ? new Date(`${busiest.date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }) : '—';
  const streakStart = S.streakEnd - D.streak.longest + 1;
  const endLabel = D.streak.longestEnd ? new Date(`${D.streak.longestEnd}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }) : '—';
  const sample = D.commitSample.size;
  const N = narrow();

  return [
    {
      name: 'Welcome to Commit City',
      // Establishing shot across the wet plaza: the city and its neon billboards, mirrored in the street.
      shot: () => ({ pos: v3(0, 4.2, narrow() ? 168 : 128), target: v3(0, 0, -20), drift: 0.5, dolly: v3(0, 0.4, -8) }),
      html: () => demo
        ? `<div class="panel-tag">// DEMO CITY · @${esc(u.login)}</div>
        <h1>Build <span class="hl">your</span> Commit City</h1>
        <p class="lead intro-lead">Every day you contribute becomes a skyscraper. Raise your own city, or tour the demo first.</p>
        ${STATS ? `<p class="fine city-count"><strong class="hl">${fmt(STATS.cities)}</strong> ${STATS.cities === 1 ? 'CITY' : 'CITIES'} BUILT SO FAR</p>` : ''}
        <div data-form-slot></div>
        <div class="cta-row"><button class="cp-btn ghost" data-action="start">▶ Tour demo</button><button class="cp-btn ghost" data-action="explore">Free roam</button></div>`
        : `<div class="panel-tag">// ${D.claimed ? 'VERIFIED · ' : ''}${esc(period)}</div>
        <h1>Welcome to <span class="hl">Commit City</span>, @${esc(u.login)}</h1>
        <p class="lead">Every day you contributed is a skyscraper, every month a district. The busier the day, the higher it climbs. ${D.calendar.length} towers, one city, built by you.</p>
        <div class="cta-row"><button class="cp-btn" data-action="start">▶ Start mission</button><button class="cp-btn ghost" data-action="explore">Free roam</button><button class="cp-btn ghost" data-action="player">Switch player</button></div>`,
      widget: () => demo && STATS ? scoreboardWidget() : `<div class="panel-tag">// CHARACTER PROFILE</div>
        <div class="profile"><img src="${esc(u.avatar_url)}&s=168" alt="" crossorigin="anonymous"><div><h3>${esc(u.name || u.login)}</h3><p>@${esc(u.login)} · since ${new Date(u.created_at).getFullYear()}</p></div></div>
        ${u.bio ? `<p class="bio">${esc(u.bio)}</p>` : ''}
        <div class="kv"><div><b>${fmt(u.public_repos)}</b><span>Repos</span></div><div><b>${fmt(u.followers)}</b><span>Followers</span></div><div><b>${fmt(D.oss.starsOwned)}</b><span>Stars</span></div></div>
        ${u.organizations?.length ? `<div class="orgs"><span>Crews</span>${u.organizations.map(o => `<img src="${esc(o.avatar_url)}${o.avatar_url.includes('?') ? '&' : '?'}s=64" alt="${esc(o.login)}" title="${esc(o.login)}">`).join('')}${u.orgCount > u.organizations.length ? `<em>+${u.orgCount - u.organizations.length}</em>` : ''}</div>` : ''}`
    },
    {
      name: 'The city you built',
      shot: () => (narrow() ? { pos: v3(-20, 100, 76), target: v3(0, 0, -6) } : { pos: v3(-26, 62, 70), target: v3(2, 2, -8), dolly: v3(12, 0, 0) }),
      html: n => `<div class="panel-tag">// MISSION ${n}</div>
        <h2>The city <span class="hl">you built</span></h2>
        <div class="big" data-count="${D.total}">${fmt(D.total)}</div>
        <p class="big-label">Contributions</p>
        <p class="lead">across <strong>${D.activeDays} active days</strong>, ${Math.round(D.activeDays / S.elapsedDays * 100)}% of the ${S.elapsedDays} days so far. Every lit building is a day you showed up.</p>
        ${D.privateContributions ? `<p class="fine">INCLUDES ${fmt(D.privateContributions)} PRIVATE CONTRIBUTIONS (COUNTS ONLY)</p>` : ''}`,
      widget: () => `<div class="panel-tag">// DISTRICT OUTPUT</div><p class="w-title"><span>Monthly</span><span class="hl">${MONTHS[S.peakMonth]} · ${fmt(D.monthly[S.peakMonth])}</span></p>${monthBars()}
        <p class="fine">${MONTHS[S.peakMonth].toUpperCase()} WAS YOUR LOUDEST MONTH.</p>`
    },
    {
      name: 'Heist day',
      focus: () => [S.busiestIndex, S.busiestIndex],
      beam: () => S.busiestIndex,
      shot: () => {
        // Street level on the avenue in front of the district, looking up at the tower.
        const p = towerAt(S.busiestIndex);
        const avenue = districtCenter(monthAt(S.busiestIndex)).z + BLOCK / 2;
        return { pos: v3(p.x + (narrow() ? 10 : 16), 4.5, avenue + 1.2), target: v3(p.x, p.y * 0.55, p.z), drift: 0.4, dolly: v3(-6, 1.5, 0) };
      },
      html: n => `<div class="panel-tag">// MISSION ${n}</div>
        <h2>Heist day: <span class="hl">${esc(busiestDate)}</span></h2>
        <div class="big" data-count="${busiest?.count || 0}">${busiest?.count || 0}</div>
        <p class="big-label">Contributions in one day</p>
        <p class="lead">The tallest tower in Commit City. Marked in gold, with the beam on.</p>`,
      widget: () => `<div class="panel-tag">// MOST WANTED DAYS</div><ol class="rank">${S.topDays.map((t, i) => `<li><span class="n">0${i + 1}</span><span class="name">${new Date(`${t.date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).toUpperCase()}</span><span class="v">${t.count}</span></li>`).join('')}</ol>`
    },
    {
      name: S.dayShare >= 60 ? 'Day shift' : 'Night shift',
      shot: () => ({ pos: v3(58, 3.2, 15), target: v3(-40, 8, 15), drift: 0.3, dolly: v3(-34, 0, 0) }),
      html: n => `<div class="panel-tag">// MISSION ${n}</div>
        <h2>${S.dayShare >= 60 ? 'Day-shift <span class="hl">operator</span>' : S.nightShare >= 25 ? 'Night-shift <span class="hl">runner</span>' : 'Always <span class="hl">online</span>'}</h2>
        <div class="big">${String(S.peakHour).padStart(2, '0')}<small>:00</small></div>
        <p class="big-label">Peak hour</p>
        <p class="lead"><strong>${S.dayShare}%</strong> of commits land between 09:00 and 18:00. <strong>${WEEKDAY_FULL[S.peakWeekday]}</strong> is when you hit hardest. Weekends get ${S.weekendShare}%.</p>
        <p class="fine">${fmt(sample)} SAMPLED COMMITS · LOCAL COMMIT TIMEZONE</p>`,
      widget: () => {
        const last = D.commitSample.lastCall;
        const lastDay = last && new Date(`${last.date}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).toUpperCase();
        return `<div class="panel-tag">// ACTIVITY SCAN</div>${hourClock()}${weekdayStrip()}${last ? `<p class="fine">LAST CALL: ${esc(last.time)} ON ${esc(lastDay)} · ${esc(last.repo.split('/')[1] || last.repo)}</p>` : ''}`;
      }
    },
    {
      name: 'Loadout',
      shot: () => ({ pos: v3(6, narrow() ? 150 : 112, narrow() ? 46 : 38), target: v3(0, 0, -4), drift: 0.4 }),
      html: n => `<div class="panel-tag">// MISSION ${n}</div>
        <h2>Primary weapon: <span class="hl">${esc(S.languages[0]?.name || '—')}</span></h2>
        <div class="big" data-count="${S.languages[0]?.pct || 0}" data-suffix="%">${S.languages[0]?.pct || 0}%</div>
        <p class="big-label">Of your commits</p>
        <p class="lead">Backed up by ${S.languages.slice(1, 3).map(l => `<strong>${esc(l.name)}</strong>`).join(' and ')}. A ${S.languages.length}-language loadout ready for any job.</p>`,
      widget: () => `<div class="panel-tag">// WEAPON WHEEL</div>${weaponWheel()}<p class="fine">REPO PRIMARY LANGUAGE, WEIGHTED BY YOUR COMMITS.</p>`
    },
    {
      name: 'Netrun: Human vs AI',
      shot: () => ({ pos: v3(-46, narrow() ? 14 : 9, -45), target: v3(8, 14, 8), dolly: v3(16, 1, 0) }),
      html: n => `<div class="panel-tag">// MISSION ${n}</div>
        <h2>Netrun: <span class="hl">human</span> vs <span class="rd">machine</span></h2>
        <div class="big" data-count="${S.humanPct}" data-suffix="%">${S.humanPct}%</div>
        <p class="big-label">Commits with no AI fingerprint</p>
        <p class="lead">${S.agentPrs > 0
          ? `You still write it. But you also ran a crew of <strong class="hl">${S.agentPrs} Copilot coding-agent ${S.agentPrs === 1 ? 'PR' : 'PRs'}</strong>, and ${D.ai.agentPrsMerged} ${D.ai.agentPrsMerged === 1 ? 'made' : 'of them made'} it to main.`
          : 'No coding agents on your crew this year. Every pull request was opened by you.'}</p>`,
      widget: () => {
        const ai = D.ai.anyCommits;
        return `<div class="panel-tag">// BREACH PROTOCOL</div>
          <div class="versus"><div class="side"><b class="cy">${fmt(sample - ai)}</b><span>HAND-WRITTEN</span></div><span class="vs">VS</span><div class="side"><b class="rd">${fmt(ai)}</b><span>AI CO-AUTHORED</span></div></div>
          ${breachGrid()}
          <p class="w-title"><span>Pull requests</span><span>you vs agents</span></p>
          <div class="split"><i style="--w:${100 - S.agentPrShare}%;--c2:${PALETTE.c}"></i><i style="--w:${S.agentPrShare}%;--c2:${PALETTE.y}"></i></div>
          <div class="legend"><div><i style="--c2:${PALETTE.c}"></i>PRs you opened<b>${S.prs}</b></div><div><i style="--c2:${PALETTE.y}"></i>Agent PRs involving you<b>${S.agentPrs}</b></div></div>
          <div class="note">ICE WARNING: Git only reveals AI when it leaves a trace, such as Co-authored-by trailers or agent PRs. Autocomplete is invisible, so this is a lower bound.</div>`;
      }
    },
    {
      name: 'Crew jobs',
      shot: () => ({ pos: v3(0, 22, narrow() ? 96 : 78), target: v3(0, 46, -150), dolly: v3(0, 4, -12) }),
      html: n => `<div class="panel-tag">// MISSION ${n}</div>
        <h2>Crew jobs: <span class="hl">other people's turf</span></h2>
        <div class="big" data-count="${S.extRepos}">${S.extRepos}</div>
        <p class="big-label">Repos you don't own</p>
        <p class="lead">You pushed <strong>${fmt(D.oss.externalCommits)} commits</strong> and <strong>${D.oss.externalPrs} pull requests</strong> into other crews' codebases. ${D.oss.externalPrsMerged} PRs landed.</p>`,
      widget: () => `<div class="panel-tag">// CREWS JOINED</div><ol class="rank">${D.oss.topExternal.map(([repo, n], i) => `<li><span class="n">0${i + 1}</span><span class="name" title="${esc(repo)}">${esc(repo)}</span><span class="v">${n}</span></li>`).join('') || '<li><span class="n">—</span><span class="name">NO CREW JOBS YET</span><span class="v">0</span></li>'}</ol>
        <div class="stat-grid" style="margin-top:.625rem"><div class="stat"><b>${fmt(D.oss.starsOwned)}</b><span>Stars on your repos</span></div><div class="stat"><b>${fmt(D.oss.forksOwned)}</b><span>Forks of your work</span></div></div>
        ${D.oss.answers ? `<p class="fine">${fmt(D.oss.answers)} DISCUSSION ${D.oss.answers === 1 ? 'ANSWER' : 'ANSWERS'} ACCEPTED AS THE SOLUTION.</p>` : ''}`
    },
    {
      // Only for snapshots that know which repos were founded (schema 3+).
      requires: () => Boolean(D.founded),
      name: 'New construction',
      mark: true,
      shot: () => ({ pos: v3(-20, 96, 92), target: v3(2, 0, -2), drift: 0.4 }),
      html: n => `<div class="panel-tag">// MISSION ${n}</div>
        <h2>New <span class="hl">construction</span></h2>
        <div class="big" data-count="${S.founded}">${S.founded}</div>
        <p class="big-label">${S.founded === 1 ? 'Repo' : 'Repos'} founded in ${D.year}</p>
        <p class="lead">${D.founded.repos.length ? 'Every day you broke ground is lit up in gold.' : S.founded ? 'All of them behind closed doors this year.' : 'No new ground broken this year. You built on what you had.'}${D.landmark ? ` Your landmark: <strong class="hl">${esc(D.landmark.name)}</strong>, ${fmt(D.landmark.stars)} stars.` : ''}</p>`,
      widget: () => {
        const lines = D.commitSample.lines;
        const permits = [...D.founded.repos].sort((a, b) => b.stars - a.stars || a.date.localeCompare(b.date)).slice(0, 5);
        return `<div class="panel-tag">// BUILDING PERMITS</div>
          ${permits.length ? `<ol class="rank">${permits.map((r, i) => `<li><span class="n">0${i + 1}</span><span class="name" title="${esc(r.name)}">${esc(r.name)}${r.language ? ` · ${esc(r.language)}` : ''}</span><span class="v">★${fmt(r.stars)}</span></li>`).join('')}</ol>` : '<p class="fine">NO PUBLIC REPOS FOUNDED THIS YEAR.</p>'}
          ${lines ? `<div class="stat-grid" style="margin-top:.625rem"><div class="stat"><b class="g">+${fmt(lines.additions)}</b><span>Lines added</span></div><div class="stat"><b class="rd">−${fmt(lines.deletions)}</b><span>Lines removed</span></div></div>
          <p class="fine">FROM ${fmt(lines.commits)} SAMPLED COMMITS.</p>` : ''}`;
      }
    },
    {
      name: 'The score',
      shot: () => ({ pos: v3(56, 26, narrow() ? 74 : 62), target: v3(-6, 20, -24), dolly: v3(-12, 0, 0) }),
      html: n => `<div class="panel-tag">// MISSION ${n}</div>
        <h2>The <span class="hl">score</span></h2>
        <div class="big" data-count="${S.mergeRate}" data-suffix="%">${S.mergeRate}%</div>
        <p class="big-label">Success rate on ${S.prs} pull requests</p>
        <p class="lead">Plus <strong>${fmt(D.counts.commits)}</strong> commits and <strong>${D.counts.reviews}</strong> reviews of other people's PRs. Your top repos are up in the sky in neon.</p>
        ${D.popularPr ? `<p class="fine">MOST TALKED-ABOUT PR: “${esc(D.popularPr.title)}” · ${fmt(D.popularPr.comments)} ${D.popularPr.comments === 1 ? 'COMMENT' : 'COMMENTS'} · ${esc(D.popularPr.repo)}</p>` : ''}`,
      widget: () => `<div class="panel-tag">// TOP REPOS</div><ol class="rank">${D.commitSample.topRepos.slice(0, 5).map(([repo, n], i) => `<li><span class="n">0${i + 1}</span><span class="name" title="${esc(repo)}">${esc(repo.split('/')[0].toLowerCase() === login ? repo.split('/')[1] : repo)}</span><span class="v">${n}</span></li>`).join('')}</ol>
        <pre class="terminal"><span class="p">$</span> git log --format=%s | sort | uniq -c | sort -rn | head -3
${D.commitSample.topMessages.slice(0, 3).map(([msg, c]) => `${String(c).padStart(4)} ${esc(msg)}`).join('\n')}</pre>
        <p class="fine">${/initial commit/i.test(S.topMsg[0]) ? `“INITIAL COMMIT” ×${S.topMsg[1]}. YOU STARTED A LOT OF NEW JOBS.` : `TOP MESSAGE: “${esc(S.topMsg[0])}” ×${S.topMsg[1]}`}</p>`
    },
    {
      name: 'Rampage',
      focus: () => [streakStart, S.streakEnd],
      shot: () => { const a = towerAt(Math.max(0, streakStart)), b = towerAt(S.streakEnd); const mid = a.clone().add(b).multiplyScalar(0.5); return { pos: v3(Math.max(-56, mid.x - 14), 52, mid.z + (narrow() ? 40 : 30)), target: v3(mid.x, 2, mid.z), dolly: v3(6, 0, 0) }; },
      html: n => `<div class="panel-tag">// MISSION ${n}</div>
        <h2>Rampage: <span class="hl">${D.streak.longest} days</span> straight</h2>
        <div class="big" data-count="${D.streak.longest}" data-prefix="×">×${D.streak.longest}</div>
        <p class="big-label">Longest streak</p>
        <p class="lead">It ended on <strong>${esc(endLabel)}</strong>. That run is lit up in gold. ${D.streak.current ? `Current streak: <strong class="hl">${D.streak.current} days</strong> and counting.` : ''}</p>`,
      widget: () => `<div class="panel-tag">// RAMPAGE METER</div><div class="rampage">${Array.from({ length: Math.min(28, Math.max(14, D.streak.longest + 1)) }, (_, i) => `<i class="${i < D.streak.longest ? 'on' : ''}" style="--i:${i}"></i>`).join('')}</div>
        <div class="stat-grid" style="margin-top:.75rem"><div class="stat"><b>${D.activeDays}</b><span>Active days</span></div><div class="stat"><b>${D.streak.current}</b><span>Current streak</span></div></div>`
    },
    {
      name: 'Mission passed',
      shot: () => ({ pos: v3(0, narrow() ? 92 : 64, narrow() ? 104 : 74), target: v3(0, 6, 0), orbit: true }),
      html: () => `<div class="panel-tag">// ${D.year} COMPLETE</div>
        <p class="persona-class">Class: ${esc(S.persona.cls)}</p>
        <h2><span class="hl">${esc(S.persona.title)}</span></h2>
        <p class="lead">${esc(S.persona.text)}</p>
        <div class="chips"><span class="chip">${esc(S.languages[0]?.name || '')} main</span><span class="chip">Peak ${String(S.peakHour).padStart(2, '0')}:00</span><span class="chip">${S.extRepos} crew jobs</span><span class="chip">${S.humanPct}% human</span></div>
        <div class="cta-row"><button class="cp-btn" data-action="share">Save card</button><button class="cp-btn ghost" data-action="explore">Free roam</button><button class="cp-btn ghost" data-action="replay">Replay</button></div>`,
      widget: () => `<div class="panel-tag">// FINAL STATS</div>
        <div class="stat-grid"><div class="stat"><b>${fmt(D.total)}</b><span>Contributions</span></div><div class="stat"><b>${fmt(D.counts.commits)}</b><span>Commits</span></div><div class="stat"><b>${S.prs}</b><span>Pull requests</span></div><div class="stat"><b>${D.counts.reviews}</b><span>Reviews given</span></div><div class="stat"><b>${S.agentPrs}</b><span>Agent PRs</span></div><div class="stat"><b>${D.streak.longest}D</b><span>Best streak</span></div>${D.founded ? `<div class="stat"><b>${S.founded}</b><span>Repos founded</span></div>` : ''}${D.commitSample.lines ? `<div class="stat"><b class="g">+${fmt(D.commitSample.lines.additions)}</b><span>Lines added</span></div>` : ''}</div>
        <p class="fine">PUBLIC GITHUB ACTIVITY · SNAPSHOT ${new Date(D.generatedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase()}</p>`
    }
  ].filter(ch => !ch.requires || ch.requires());
}

function countUp(el) {
  const target = Number(el.dataset.count);
  const suffix = el.dataset.suffix || '';
  const prefix = el.dataset.prefix || '';
  if (reduced || !Number.isFinite(target)) return;
  const start = performance.now();
  const step = now => {
    if (!el.isConnected) return;
    const t = Math.min(1, (now - start) / 1300);
    el.textContent = prefix + fmt(Math.round(target * (1 - Math.pow(1 - t, 4)))) + suffix;
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

let cardTimers = [];
function missionCard(index, passed) {
  if (reduced) return;
  const card = $('#mission-card');
  cardTimers.forEach(clearTimeout);
  card.classList.remove('show-passed', 'show-title');
  void card.offsetWidth;
  $('#mc-num').textContent = index === CHAPTERS.length - 1 ? 'FINALE' : `MISSION ${String(index).padStart(2, '0')}`;
  $('#mc-name').textContent = CHAPTERS[index].name;
  $('#mc-respect').textContent = 'RESPECT +';
  if (passed) {
    card.classList.add('show-passed');
    cardTimers.push(setTimeout(() => card.classList.add('show-title'), 1050));
  } else {
    card.classList.add('show-title');
  }
}

function showChapter(i, { passed = false } = {}) {
  const prev = state.index;
  state.index = i;
  state.elapsed = 0;
  const ch = CHAPTERS[i];
  state.chapter = ch;
  const panel = $('#chapter');
  const widget = $('#widget');
  panel.innerHTML = ch.html(String(i).padStart(2, '0'));
  widget.innerHTML = ch.widget ? ch.widget() : '';
  [panel, widget].forEach(el => { el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter'); });
  $('#stage').scrollTop = 0;
  $$('#chapter [data-count]').forEach(countUp);
  $$('#chapter [data-action], #widget [data-action]').forEach(btn => btn.addEventListener('click', () => handleAction(btn.dataset.action, btn)));
  mountForms(panel);
  requestAnimationFrame(updateScrollHints);
  $('#chapter-count').textContent = `${String(i + 1).padStart(2, '0')} / ${String(CHAPTERS.length).padStart(2, '0')}`;
  $('#prev').disabled = i === 0;
  $('#next').disabled = i === CHAPTERS.length - 1;
  $('#minimap-label').textContent = i === 0 ? 'COMMIT CITY' : ch.name.toUpperCase();
  if (i > 0 && i !== prev) missionCard(i, passed || i === CHAPTERS.length - 1);
  if (webgl) {
    const range = ch.focus ? ch.focus() : [-10, -10];
    towerMat.uniforms.uRange.value.set(range[0], range[1]);
    towerMat.uniforms.uMark.value = ch.mark ? 1 : 0;
    state.dimTarget = ch.focus || ch.mark ? 1 : 0;
    state.beamTarget = ch.beam ? 1 : 0;
    if (ch.beam) { const p = towerAt(ch.beam()); beam.position.x = p.x; beam.position.z = p.z; }
    const marked = ch.mark ? D.calendar.findIndex(c => D.founded?.repos.some(r => r.date === c.date)) : -1;
    state.objective = ch.focus ? towerAt(Math.round((range[0] + range[1]) / 2)) : marked >= 0 ? towerAt(marked) : null;
    state.shot = ch.shot();
    flyTo(state.shot);
    state.glitch = reduced ? 0 : 1;
  }
  updateProgress();
}

function updateProgress() {
  $$('#progress button').forEach((b, i) => {
    b.style.setProperty('--p', `${i < state.index ? 100 : i === state.index ? Math.max(6, state.elapsed / CHAPTER_MS * 100) : 0}%`);
    if (i === state.index) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  });
}

function setPlaying(on) {
  state.playing = on;
  $('#play').setAttribute('aria-label', on ? 'Pause' : 'Play');
  $('#play-icon').setAttribute('d', on ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z');
}

function go(i, opts) {
  const next = Math.max(0, Math.min(CHAPTERS.length - 1, i));
  if (next !== state.index) showChapter(next, opts);
}

function setExplore(on) {
  state.exploring = on;
  document.body.classList.toggle('exploring', on);
  $('#explore-panel').hidden = !on;
  $('#explore-toggle').setAttribute('aria-pressed', String(on));
  $('#explore-toggle').textContent = on ? 'Missions' : 'Free roam';
  if (!webgl) return;
  controls.enabled = on;
  if (on) {
    setPlaying(false);
    towerMat.uniforms.uRange.value.set(-10, -10);
    towerMat.uniforms.uMark.value = 0;
    state.dimTarget = 0;
    state.beamTarget = 0;
    state.objective = null;
    controls.target.copy(cam.target);
    cam.t = 1;
  } else {
    $('#tooltip').hidden = true;
    showChapter(state.index);
  }
}

function handleAction(action, trigger) {
  if (action === 'start') { go(1); setPlaying(true); syncTourMusic(); }
  if (action === 'explore') setExplore(true);
  if (action === 'replay') go(0);
  if (action === 'share') openShare(trigger);
  if (action === 'player') openPlayer(trigger);
}

const num = v => (v == null ? '…' : fmt(v));
function buildDashboard() {
  $('#dashboard').innerHTML = `
    <div class="stat"><b>${fmt(D.total)}</b><span>Contributions</span></div>
    <div class="stat"><b>${D.activeDays}</b><span>Active days</span></div>
    <div class="stat"><b>${num(D.counts.commits)}</b><span>Commits</span></div>
    <div class="stat"><b>${num(D.counts.prs)}</b><span>PRs · ${S.mergeRate}% merged</span></div>
    <div class="stat"><b>${num(D.counts.reviews)}</b><span>Reviews given</span></div>
    <div class="stat"><b>${D.streak.longest}D</b><span>Longest streak</span></div>
    <div class="stat"><b>${S.humanPct}%</b><span>No AI signal</span></div>
    <div class="stat"><b>${num(D.ai.agentPrs)}</b><span>Agent PRs</span></div>
    <div class="stat"><b>${S.extRepos}</b><span>External repos</span></div>
    <div class="stat"><b>${fmt(D.oss.starsOwned)}</b><span>Stars earned</span></div>
    ${D.founded ? `<div class="stat"><b>${S.founded}</b><span>Repos founded</span></div>` : ''}
    ${D.commitSample.lines ? `<div class="stat"><b>+${fmt(D.commitSample.lines.additions)}</b><span>Lines added (sample)</span></div>` : ''}
    ${D.user.orgCount ? `<div class="stat"><b>${D.user.orgCount}</b><span>Public orgs</span></div>` : ''}
    ${D.oss.answers ? `<div class="stat"><b>${D.oss.answers}</b><span>Answers accepted</span></div>` : ''}
    <div class="wide"><p class="w-title"><span>Monthly</span></p>${monthBars()}</div>`;
}

function renderHudStatus() {
  const star = on => `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="${on ? 'on' : 'off'}" d="M12 2l2.9 6.6 7.1.7-5.4 4.7 1.6 7L12 17.3 5.8 21l1.6-7L2 9.3l7.1-.7z"/></svg>`;
  $('#wanted').innerHTML = Array.from({ length: 5 }, (_, i) => star(i < S.wanted)).join('');
  $('#wanted').setAttribute('aria-label', `Heat level ${S.wanted} of 5`);
  $('#wanted').title = `Heat level ${S.wanted}/5 based on ${fmt(D.total)} contributions`;
  const el = $('#cred');
  if (reduced) { el.textContent = fmt(D.total); return; }
  const start = performance.now();
  const step = now => { const t = Math.min(1, (now - start) / 2200); el.textContent = fmt(Math.round(D.total * (1 - Math.pow(1 - t, 3)))); if (t < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

/* ---------- Minimap ---------- */
const mini = $('#minimap').getContext('2d');
function drawMinimap() {
  const W = 340, cx = W / 2, cy = W / 2, scale = 1.55;
  mini.save();
  mini.clearRect(0, 0, W, W);
  mini.beginPath();
  mini.arc(cx, cy, W / 2 - 2, 0, Math.PI * 2);
  mini.clip();
  mini.fillStyle = '#0b0f15';
  mini.fillRect(0, 0, W, W);
  const dir = new THREE.Vector3();
  camera.getWorldDirection(dir);
  const f = new THREE.Vector2(dir.x, dir.z);
  if (f.lengthSq() < 1e-4) f.set(0, -1);
  f.normalize();
  const rgt = new THREE.Vector2(-f.y, f.x);
  const ox = cam.target.x, oz = cam.target.z;
  const map = (x, z) => { const dx = x - ox, dz = z - oz; return [cx + (dx * rgt.x + dz * rgt.y) * scale, cy - (dx * f.x + dz * f.y) * scale]; };
  mini.strokeStyle = 'rgba(255,255,255,0.08)';
  mini.lineWidth = 6;
  for (let g = -300; g <= 300; g += 30) {
    const [a1, b1] = map(g, -300), [a2, b2] = map(g, 300);
    mini.beginPath(); mini.moveTo(a1, b1); mini.lineTo(a2, b2); mini.stroke();
    const [c1, d1] = map(-300, g + BLOCK / 2), [c2, d2] = map(300, g + BLOCK / 2);
    mini.beginPath(); mini.moveTo(c1, d1); mini.lineTo(c2, d2); mini.stroke();
  }
  mini.fillStyle = '#1d2533';
  cityFootprints.forEach(([x, z, w]) => {
    const [sx, sy] = map(x, z);
    if (sx < -20 || sx > W + 20 || sy < -20 || sy > W + 20) return;
    mini.fillRect(sx - w * scale / 2, sy - w * scale / 2, w * scale, w * scale);
  });
  towers.userData.positions.forEach(p => {
    if (p.t <= 0) return;
    const [sx, sy] = map(p.x, p.z);
    mini.fillStyle = p.t > 0.75 ? PALETTE.y : p.t > 0.45 ? PALETTE.c : p.t > 0.22 ? PALETTE.r : PALETTE.m;
    mini.fillRect(sx - 1.6, sy - 1.6, 3.2, 3.2);
  });
  if (state.objective) {
    const [sx, sy] = map(state.objective.x, state.objective.z);
    const pulse = 8 + Math.sin(performance.now() / 180) * 3;
    mini.strokeStyle = PALETTE.y;
    mini.lineWidth = 3;
    mini.beginPath(); mini.arc(sx, sy, pulse, 0, Math.PI * 2); mini.stroke();
  }
  const [px, py] = map(camera.position.x, camera.position.z);
  const ax = Math.max(18, Math.min(W - 18, px)), ay = Math.max(18, Math.min(W - 18, py));
  mini.translate(ax, ay);
  mini.fillStyle = '#ffffff';
  mini.beginPath(); mini.moveTo(0, -14); mini.lineTo(10, 10); mini.lineTo(0, 4); mini.lineTo(-10, 10); mini.closePath(); mini.fill();
  mini.restore();
  const northA = Math.atan2(-f.x, -f.y);
  mini.fillStyle = '#fcee0a';
  mini.font = '700 22px Rajdhani, sans-serif';
  mini.textAlign = 'center';
  mini.fillText('N', cx + Math.sin(northA) * 140, cy - Math.cos(northA) * 140 + 8);
}

/* ---------- Render loop ---------- */
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const carMatrix = new THREE.Matrix4();
const carQuat = new THREE.Quaternion();
const yAxis = new THREE.Vector3(0, 1, 0);
const dollyOffset = new THREE.Vector3();
const carPos = new THREE.Vector3();
const fadeScale = new THREE.Vector3();
const noTurn = new THREE.Quaternion();
const quarterTurn = new THREE.Quaternion().setFromAxisAngle(yAxis, Math.PI / 2);
// Vehicles shrink away as they pass the camera; up close their HDR lights would bloom into a white blob.
const nearFade = (p, near, far) => fadeScale.setScalar(Math.min(1, Math.max(0, (p.distanceTo(camera.position) - near) / (far - near))));
// Card shots hold still, so a car heading for the lens would sit there as a glare blob: there they fade from farther out.
let cardShot = false;
// Street traffic fades out over a few units as it reaches the pedestrian plaza.
const outsidePlaza = p => Math.min(1, Math.max(0, Math.max(Math.abs(p.x) - CORE.x, CORE.z + 2.5 - p.z, p.z - PLAZA_Z) / 6));
let hoverIndex = -1;
let frame = 0;

// Everything in the city that moves with time (lights, signs, traffic, billboards, rain), as seen from the current camera.
// The live loop calls it every frame; the GIF recorder calls it with its own frame times.
function animateWorld(time) {
  [skyMat, streetMat, towerMat, cityMat, beam.material, beacons.material, rain.material].forEach(mat => { mat.uniforms.uTime.value = time; });
  gradePass.uniforms.uTime.value = time;
  rain.material.uniforms.uCenter.value.copy(camera.position);
  carData.forEach((c, i) => {
    const a = c.phase + time * c.speed;
    const x = Math.cos(a) * c.rx, z = Math.sin(a) * c.rz + c.cz;
    const tx = -Math.sin(a) * c.rx * Math.sign(c.speed), tz = Math.cos(a) * c.rz * Math.sign(c.speed);
    carQuat.setFromAxisAngle(yAxis, Math.atan2(-tz, tx));
    carPos.set(x, c.y + Math.sin(time * 0.7 + i) * 0.6, z);
    carMatrix.compose(carPos, carQuat, cardShot ? nearFade(carPos, 16, 36) : nearFade(carPos, 8, 18));
    cars.setMatrixAt(i, carMatrix);
  });
  cars.instanceMatrix.needsUpdate = true;
  trafficData.forEach((c, i) => {
    const along = (((c.offset + time * c.speed) % 360) - 180) * c.dir;
    if (c.alongZ) carPos.set(c.line, 0.45, along); else carPos.set(along, 0.45, c.line);
    carMatrix.compose(carPos, c.alongZ ? noTurn : quarterTurn, (cardShot ? nearFade(carPos, 20, 55) : nearFade(carPos, 3, 9)).multiplyScalar(outsidePlaza(carPos)));
    traffic.setMatrixAt(i, carMatrix);
  });
  traffic.instanceMatrix.needsUpdate = true;
  lights.forEach(l => { l.rotation.z = Math.sin(time * 0.25 + l.userData.phase) * 0.45; l.rotation.x = Math.cos(time * 0.2 + l.userData.phase) * 0.3 - 0.1; });
  holos.forEach(h => {
    if (!h.userData.fixed) h.lookAt(camera.position.x, h.position.y, camera.position.z);
    // Repo billboards stutter like failing neon tubes, twice every 2.5 s. Every cycle here divides the 5 s GIF loop.
    const cycle = (time * 0.4 + h.userData.phase * 0.1) % 1;
    const blink = h.userData.repo && !reduced && ((cycle > 0.85 && cycle < 0.885) || (cycle > 0.92 && cycle < 0.98)) ? 0.12 : 1;
    h.material.opacity = (0.82 + Math.sin(time * 0.8 * Math.PI + h.userData.phase) * 0.12) * blink;
  });
}

function animate() {
  requestAnimationFrame(animate);
  const rawDt = clock.getDelta();
  const dt = Math.min(0.05, rawDt);
  const time = clock.elapsedTime;
  frame++;
  state.glitch = Math.max(0, state.glitch - dt * 2.2);
  gradePass.uniforms.uGlitch.value = state.glitch;
  if (towerMat.uniforms.uRise.value < 1) towerMat.uniforms.uRise.value = Math.min(1, towerMat.uniforms.uRise.value + dt * 0.4);
  const dim = towerMat.uniforms.uDim;
  dim.value += ((state.dimTarget || 0) - dim.value) * Math.min(1, dt * 3);
  const bo = beam.material.uniforms.uOpacity;
  bo.value += ((state.beamTarget || 0) - bo.value) * Math.min(1, dt * 2.5);
  animateWorld(time);

  if (state.exploring) {
    controls.update();
    cam.target.copy(controls.target);
  } else if (cam.t < 1) {
    cam.t = Math.min(1, cam.t + dt / cam.dur);
    const k = ease(cam.t);
    camera.position.lerpVectors(cam.fromPos, cam.toPos, k);
    camera.position.y += cam.lift * Math.sin(Math.PI * k);
    cam.target.lerpVectors(cam.fromTgt, cam.toTgt, k);
    camera.lookAt(cam.target);
  } else if (reduced) {
    camera.lookAt(cam.target);
  } else {
    // After arriving, dolly shots keep cruising (easing to a stop after ~12 s); the others sway gently or orbit.
    cam.idle += dt;
    const travel = 1 - Math.pow(1 - Math.min(cam.idle / 12, 1), 2);
    const move = cam.dolly ? dollyOffset.copy(cam.dolly).multiplyScalar(travel) : dollyOffset.set(0, 0, 0);
    cam.target.copy(cam.toTgt).add(move);
    if (cam.orbit) {
      const r = Math.hypot(cam.toPos.x - cam.toTgt.x, cam.toPos.z - cam.toTgt.z);
      const a = Math.atan2(cam.toPos.x - cam.toTgt.x, cam.toPos.z - cam.toTgt.z) + cam.idle * 0.05;
      camera.position.set(cam.toTgt.x + Math.sin(a) * r, cam.toPos.y, cam.toTgt.z + Math.cos(a) * r);
    } else {
      const amp = cam.drift ?? 1, s = cam.idle;
      camera.position.set(cam.toPos.x + move.x + Math.sin(s * 0.17) * 2.2 * amp, cam.toPos.y + move.y + Math.sin(s * 0.23) * 0.8 * amp, cam.toPos.z + move.z + Math.sin(s * 0.13) * 1.6 * amp);
    }
    camera.lookAt(cam.target);
  }

  if (state.playing && !state.exploring) {
    // Real time (not the clamped animation step), so slow devices stay in sync with the music.
    state.elapsed += Math.min(rawDt, 0.5) * 1000;
    if (state.elapsed >= CHAPTER_MS) {
      if (state.index < CHAPTERS.length - 1) {
        // Keep the time past the mark, so the missions don't drift off the music's bar lines.
        const carry = state.elapsed - CHAPTER_MS;
        go(state.index + 1, { passed: true });
        state.elapsed = Math.min(carry, CHAPTER_MS);
      } else setPlaying(false);
    }
    updateProgress();
  }
  if (!mobile && frame % 2 === 0) drawMinimap();
  composer.render();
}

function onPointerMove(event) {
  if (!state.exploring || !webgl) return;
  if (event.target !== renderer.domElement) {
    if (hoverIndex !== -1) { hoverIndex = -1; towerMat.uniforms.uRange.value.set(-10, -10); state.objective = null; }
    $('#tooltip').hidden = true;
    return;
  }
  pointer.set((event.clientX / innerWidth) * 2 - 1, -(event.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObject(towers)[0];
  const tip = $('#tooltip');
  if (hit && hit.instanceId !== undefined) {
    const c = D.calendar[hit.instanceId];
    if (hoverIndex !== hit.instanceId) {
      hoverIndex = hit.instanceId;
      towerMat.uniforms.uRange.value.set(hoverIndex, hoverIndex);
      state.objective = towerAt(hoverIndex);
      const label = new Date(`${c.date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).toUpperCase();
      tip.innerHTML = `<b>${c.count}</b>${c.count === 1 ? 'CONTRIBUTION' : 'CONTRIBUTIONS'} · ${label}`;
    }
    tip.hidden = false;
    tip.style.left = `${event.clientX}px`;
    tip.style.top = `${event.clientY}px`;
  } else if (hoverIndex !== -1) {
    hoverIndex = -1;
    towerMat.uniforms.uRange.value.set(-10, -10);
    state.objective = null;
    tip.hidden = true;
  }
}

/* ---------- Share card ---------- */
const avatarImg = new Image();
avatarImg.crossOrigin = 'anonymous';

function cutRect(x, px, py, w, h, c) {
  x.beginPath();
  x.moveTo(px, py); x.lineTo(px + w - c, py); x.lineTo(px + w, py + c); x.lineTo(px + w, py + h); x.lineTo(px + c, py + h); x.lineTo(px, py + h - c); x.closePath();
}

// Every card angle shows the whole city. The first is the starter screen's view across the wet plaza (where its dolly
// ends), framed exactly like it; the landscape cards shift the others right to make room for the numbers.
const CARD_SHOTS = [
  () => ({ pos: v3(0, 4.6, 120), target: v3(0, 0.4, -28), centered: true }),
  () => ({ pos: v3(-98, 88, 116), target: v3(8, 0, -6) }),
  () => ({ pos: v3(2, 178, 30), target: v3(0, 0, 0) }),
  () => ({ pos: v3(0, 2.4, 200), target: v3(0, 22, 0) }),
  () => { const p = towerAt(S.busiestIndex); return { pos: v3(p.x + 14, 3.5, districtCenter(monthAt(S.busiestIndex)).z + BLOCK / 2 + 1), target: v3(p.x, p.y * 0.6, p.z) }; },
  () => ({ pos: v3(82, 3.4, 19), target: v3(-50, 9, 14) }),
  () => ({ pos: v3(24, 34, -96), target: v3(0, 4, 40) }),
  () => ({ pos: v3(-58, 20, -42), target: v3(24, 10, 24) }),
  () => ({ pos: v3(104, 112, 124), target: v3(-4, 0, -8) })
];
const cardAngle = { index: 0, queue: [] };
function nextCardAngle() {
  if (!cardAngle.queue.length) {
    cardAngle.queue = CARD_SHOTS.map((_, i) => i).filter(i => i !== cardAngle.index).sort(() => Math.random() - 0.5);
  }
  cardAngle.index = cardAngle.queue.shift();
}

// Renders clean frames (no tour highlights, towers fully risen, no glitch) at exactly width × height from `shot`, then
// restores the live view. `draw(render)` gets render(time?), which renders one frame into the WebGL canvas with the
// city animated to `time` (default: now). All of this runs in one task, so the page never shows these frames.
// `shiftX` moves the city's center right by that fraction of the width, leaving room for text on the left.
function withShot(width, height, shot, draw, { shiftX = 0, grain = true } = {}) {
  const u = towerMat.uniforms;
  const saved = {
    pos: camera.position.clone(), quat: camera.quaternion.clone(), aspect: camera.aspect, ratio: renderer.getPixelRatio(),
    rise: u.uRise.value, dim: u.uDim.value, range: u.uRange.value.clone(), mark: u.uMark.value,
    beam: beam.material.uniforms.uOpacity.value, glitch: gradePass.uniforms.uGlitch.value
  };
  u.uRise.value = 1; u.uDim.value = 0; u.uRange.value.set(-10, -10); u.uMark.value = 0;
  beam.material.uniforms.uOpacity.value = 0;
  gradePass.uniforms.uGlitch.value = 0;
  gradePass.uniforms.uGrain.value = grain ? 1 : 0;
  cardShot = true;
  camera.position.copy(shot.pos);
  const full = width * (1 + 2 * shiftX);
  camera.aspect = full / height;
  if (shiftX) camera.setViewOffset(full, height, 0, 0, width, height);
  camera.updateProjectionMatrix();
  camera.lookAt(shot.target);
  holos.forEach(h => { if (!h.userData.fixed) h.lookAt(camera.position.x, h.position.y, camera.position.z); });
  rain.material.uniforms.uCenter.value.copy(camera.position);
  try {
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    composer.setPixelRatio(1);
    composer.setSize(width, height);
    gradePass.uniforms.uRes.value.set(width, height);
    draw((time = clock.elapsedTime) => {
      animateWorld(time);
      composer.render();
    });
  } finally {
    renderer.setPixelRatio(saved.ratio);
    renderer.setSize(innerWidth, innerHeight);
    composer.setPixelRatio(saved.ratio);
    composer.setSize(innerWidth, innerHeight);
    gradePass.uniforms.uRes.value.set(innerWidth, innerHeight);
    camera.clearViewOffset();
    camera.aspect = saved.aspect;
    camera.updateProjectionMatrix();
    camera.position.copy(saved.pos);
    camera.quaternion.copy(saved.quat);
    u.uRise.value = saved.rise; u.uDim.value = saved.dim; u.uRange.value.copy(saved.range); u.uMark.value = saved.mark;
    beam.material.uniforms.uOpacity.value = saved.beam;
    gradePass.uniforms.uGlitch.value = saved.glitch;
    gradePass.uniforms.uGrain.value = 1;
    cardShot = false;
  }
}

function shootCity(target, dx, dy, width, height, shot, opts) {
  withShot(width, height, shot, render => {
    render();
    target.drawImage(renderer.domElement, 0, 0, width, height, dx, dy, width, height);
  }, opts);
}

function drawLogo(x, px, py, scale = 1) {
  x.save();
  x.translate(px, py);
  x.scale(scale, scale);
  x.transform(1, 0, -0.18, 1, 0, 0);
  x.fillStyle = PALETTE.y;
  x.fillRect(0, 0, 300, 92);
  x.fillStyle = '#000';
  x.font = '700 22px Rajdhani';
  x.fillText('G I T', 22, 32);
  x.font = '52px Anton';
  x.fillText('REWIND', 20, 82);
  x.restore();
}

// Shrinks the font until `text` fits in maxWidth.
function fitText(x, text, px, py, maxWidth, size, family) {
  let s = size;
  do { x.font = `${family.startsWith('700') ? '700 ' : ''}${s}px ${family.replace(/^700 /, '')}`; s -= 2; } while (s > 10 && x.measureText(text).width > maxWidth);
  x.fillText(text, px, py);
}

// "BUILT BY @AZUREKID", right-aligned at (right, baseline). Returns its width.
const CREDIT = '@AZUREKID';
function drawCredit(x, right, baseline, size) {
  x.save();
  x.textAlign = 'left';
  x.font = `700 ${size}px Rajdhani`;
  const by = 'BUILT BY ';
  const wBy = x.measureText(by).width, wName = x.measureText(CREDIT).width;
  x.fillStyle = '#8b9bb0';
  x.fillText(by, right - wBy - wName, baseline);
  x.fillStyle = PALETTE.y;
  x.fillText(CREDIT, right - wName, baseline);
  x.restore();
  return wBy + wName;
}

function drawMissionStamp(x, cx, cy, size) {
  x.save();
  x.translate(cx, cy);
  x.rotate(-0.05);
  x.textAlign = 'center';
  x.font = `${size}px Anton`;
  x.lineWidth = size / 8.8;
  x.strokeStyle = '#000';
  x.strokeText('MISSION PASSED', 0, 0);
  x.fillStyle = PALETTE.y;
  x.fillText('MISSION PASSED', 0, 0);
  x.restore();
}

function drawAvatar(x, px, py, size) {
  if (!avatarImg.complete || !avatarImg.naturalWidth) return;
  try {
    x.save();
    cutRect(x, px, py, size, size, size / 4.8);
    x.clip();
    x.drawImage(avatarImg, px, py, size, size);
  } catch { /* avatar unavailable */ } finally { x.restore(); }
}

const cardPeriod = () => (D.partialYear ? `${D.year} SO FAR` : String(D.year));
const cardStats = () => [[num(D.counts.commits), 'COMMITS'], [num(D.counts.prs), 'PULL REQUESTS'], [`${S.humanPct}%`, 'HUMAN-WRITTEN'], [num(D.ai.agentPrs), 'AGENT PRS'], [String(S.extRepos), 'CREW JOBS'], [`${D.streak.longest}D`, 'RAMPAGE']];
const cardFooter = () => `PUBLIC GITHUB ACTIVITY · ${location.host}${demo ? '' : cityPath(D.user.login, D.year)}`;

function drawStatChips(x, left, top, cols, w, h, gapX, gapY, valueSize) {
  cardStats().forEach(([v, l], i) => {
    const px = left + (i % cols) * (w + gapX), py = top + Math.floor(i / cols) * (h + gapY);
    cutRect(x, px, py, w, h, 14);
    x.fillStyle = 'rgba(255,255,255,.06)';
    x.fill();
    x.fillStyle = i === 2 ? PALETTE.c : i === 3 ? PALETTE.y : '#fff';
    x.fillRect(px, py, 4, h);
    x.font = `${valueSize}px Anton`;
    x.fillText(v, px + 20, py + h * 0.57);
    x.fillStyle = '#8b9bb0';
    x.font = '700 15px Rajdhani';
    x.fillText(l, px + 20, py + h * 0.87);
  });
}

function drawBigNumber(x, px, py, size, maxWidth) {
  x.font = `${size}px Anton`;
  let s = size;
  while (s > 40 && x.measureText(fmt(D.total)).width > maxWidth) { s -= 4; x.font = `${s}px Anton`; }
  [[PALETTE.r, 6], [PALETTE.c, -6], [PALETTE.y, 0]].forEach(([color, off]) => { x.fillStyle = color; x.fillText(fmt(D.total), px + off, py); });
}

const loadCardFonts = () => Promise.allSettled([document.fonts.load('60px Anton'), document.fonts.load('700 20px Rajdhani'), document.fonts.load('20px "Share Tech Mono"')]);

// The 1080 × 1350 portrait card: the city on top (reflections included), the player and the year's numbers below.
function drawPortrait(x) {
  const IMG = 840;
  x.fillStyle = '#05060a';
  x.fillRect(0, 0, 1080, 1350);
  if (webgl) shootCity(x, 0, 0, 1080, IMG, CARD_SHOTS[cardAngle.index]());
  const top = x.createLinearGradient(0, 0, 0, 220);
  top.addColorStop(0, 'rgba(5,6,10,.75)');
  top.addColorStop(1, 'rgba(5,6,10,0)');
  x.fillStyle = top;
  x.fillRect(0, 0, 1080, 220);
  const fade = x.createLinearGradient(0, IMG - 160, 0, IMG);
  fade.addColorStop(0, 'rgba(5,6,10,0)');
  fade.addColorStop(1, '#05060a');
  x.fillStyle = fade;
  x.fillRect(0, IMG - 160, 1080, 160);

  drawLogo(x, 56, 54);
  x.textAlign = 'right';
  x.font = '700 24px Rajdhani';
  x.fillStyle = '#fff';
  x.fillText(`COMMIT CITY // ${cardPeriod()}`, 1024, 84);
  x.fillStyle = PALETTE.g;
  x.font = '40px Anton';
  x.fillText(`◈ ${fmt(D.total)}`, 1024, 132);
  x.textAlign = 'left';
  drawMissionStamp(x, 540, IMG - 18, 88);

  const row = IMG + 36;
  drawAvatar(x, 56, row, 96);
  x.fillStyle = PALETTE.c;
  x.font = '700 20px Rajdhani';
  x.fillText(`CLASS: ${S.persona.cls.toUpperCase()}`, 176, row + 22);
  x.fillStyle = '#fff';
  fitText(x, `@${D.user.login.toUpperCase()}`, 174, row + 74, 850, 50, 'Anton');
  x.fillStyle = PALETTE.y;
  x.font = '700 24px Rajdhani';
  x.fillText(S.persona.title.toUpperCase(), 176, row + 104);

  const numY = row + 236;
  drawBigNumber(x, 56, numY, 132, 960);
  x.fillStyle = '#cdd7e3';
  x.font = '700 24px Rajdhani';
  x.fillText(`CONTRIBUTIONS · ${D.activeDays} ACTIVE DAYS`, 60, numY + 32);
  drawStatChips(x, 56, numY + 50, 3, 310, 70, 20, 10, 34);

  const credit = drawCredit(x, 1024, 1334, 20);
  x.fillStyle = '#5c6a7d';
  fitText(x, cardFooter(), 56, 1334, 1024 - 56 - credit - 28, 16, '"Share Tech Mono"');
}

// The landscape (16:9) layout: the city fills the frame, shifted right; the player and numbers sit on the left.
// Drawn at 1600 × 900; the GIF draws the same overlay scaled down.
const LANDSCAPE = { w: 1600, h: 900, shiftX: 0.13 };
function drawLandscapeOverlay(x) {
  const side = x.createLinearGradient(0, 0, 860, 0);
  side.addColorStop(0, 'rgba(5,6,10,.94)');
  side.addColorStop(0.55, 'rgba(5,6,10,.7)');
  side.addColorStop(1, 'rgba(5,6,10,0)');
  x.fillStyle = side;
  x.fillRect(0, 0, 860, 900);
  const top = x.createLinearGradient(0, 0, 0, 170);
  top.addColorStop(0, 'rgba(5,6,10,.6)');
  top.addColorStop(1, 'rgba(5,6,10,0)');
  x.fillStyle = top;
  x.fillRect(0, 0, 1600, 170);
  const bottom = x.createLinearGradient(0, 780, 0, 900);
  bottom.addColorStop(0, 'rgba(5,6,10,0)');
  bottom.addColorStop(1, 'rgba(5,6,10,.75)');
  x.fillStyle = bottom;
  x.fillRect(0, 780, 1600, 120);

  drawLogo(x, 56, 50, 0.8);
  x.textAlign = 'left';
  x.fillStyle = PALETTE.c;
  x.font = '700 26px Rajdhani';
  x.fillText(`COMMIT CITY // ${cardPeriod()}`, 60, 190);
  drawMissionStamp(x, 1340, 100, 72);

  const row = 224;
  drawAvatar(x, 56, row, 112);
  x.fillStyle = PALETTE.c;
  x.font = '700 21px Rajdhani';
  x.fillText(`CLASS: ${S.persona.cls.toUpperCase()}`, 194, row + 26);
  x.fillStyle = '#fff';
  fitText(x, `@${D.user.login.toUpperCase()}`, 192, row + 84, 580, 58, 'Anton');
  x.fillStyle = PALETTE.y;
  fitText(x, S.persona.title.toUpperCase(), 194, row + 114, 580, 25, '700 Rajdhani');

  const numY = 552;
  drawBigNumber(x, 56, numY, 172, 720);
  x.fillStyle = '#cdd7e3';
  x.font = '700 26px Rajdhani';
  x.fillText(`CONTRIBUTIONS · ${D.activeDays} ACTIVE DAYS`, 60, numY + 38);
  drawStatChips(x, 56, numY + 66, 3, 236, 70, 14, 12, 32);

  drawCredit(x, 1544, 862, 26);
  x.fillStyle = '#5c6a7d';
  fitText(x, cardFooter(), 56, 862, 800, 18, '"Share Tech Mono"');
}

function drawLandscape(x) {
  x.fillStyle = '#05060a';
  x.fillRect(0, 0, LANDSCAPE.w, LANDSCAPE.h);
  const shot = CARD_SHOTS[cardAngle.index]();
  if (webgl) shootCity(x, 0, 0, LANDSCAPE.w, LANDSCAPE.h, shot, { shiftX: shot.centered ? 0 : LANDSCAPE.shiftX });
  drawLandscapeOverlay(x);
}

async function drawCard(format) {
  await loadCardFonts();
  const c = $('#card');
  const portrait = format === 'portrait';
  c.width = portrait ? 1080 : LANDSCAPE.w;
  c.height = portrait ? 1350 : LANDSCAPE.h;
  const x = c.getContext('2d');
  if (portrait) drawPortrait(x); else drawLandscape(x);
}

// The 1200 × 630 link-preview image (Open Graph): the entrance view with the player's headline. The demo city renders
// the site's default preview, with the pitch instead of a player.
async function drawPreview(canvas) {
  await loadCardFonts();
  const x = canvas.getContext('2d');
  x.fillStyle = '#05060a';
  x.fillRect(0, 0, 1200, 630);
  if (webgl) shootCity(x, 0, 0, 1200, 630, CARD_SHOTS[0](), { grain: false });
  const fade = x.createLinearGradient(0, 330, 0, 630);
  fade.addColorStop(0, 'rgba(5,6,10,0)');
  fade.addColorStop(1, 'rgba(5,6,10,.92)');
  x.fillStyle = fade;
  x.fillRect(0, 330, 1200, 300);
  const top = x.createLinearGradient(0, 0, 0, 150);
  top.addColorStop(0, 'rgba(5,6,10,.6)');
  top.addColorStop(1, 'rgba(5,6,10,0)');
  x.fillStyle = top;
  x.fillRect(0, 0, 1200, 150);
  drawLogo(x, 44, 36, 0.8);
  drawCredit(x, 1156, 72, 24);
  x.fillStyle = '#fff';
  const headline = demo ? 'YOUR GITHUB YEAR AS A NEON CITY' : `@${D.user.login.toUpperCase()}'S COMMIT CITY ${D.year}`;
  fitText(x, headline, 48, 540, 1104, 64, 'Anton');
  x.fillStyle = PALETTE.y;
  const sub = demo ? 'EVERY TOWER IS A DAY OF COMMITS · BUILD YOURS IN SECONDS' : `${fmt(D.total)} CONTRIBUTIONS · ${D.activeDays} ACTIVE DAYS · ${D.streak.longest}-DAY STREAK`;
  fitText(x, sub, 50, 588, 1100, 28, '700 Rajdhani');
  return canvas;
}

// Signed-in owners store their city's link preview, so a shared link unfurls with this city instead of the default.
async function uploadPreview() {
  const canvas = await drawPreview(Object.assign(document.createElement('canvas'), { width: 1200, height: 630 }));
  for (const quality of [0.86, 0.72, 0.58]) {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.size > 600 * 1024) continue;
    await fetch(`/api/card/${encodeURIComponent(D.user.login)}/${D.year}`, { method: 'PUT', body: blob, headers: { 'Content-Type': 'image/jpeg' } });
    return;
  }
}

// The animated card: five seconds of the city at night from a fixed camera, so only the lights, signs, billboards,
// traffic and rain move. The blinking lights all repeat within 5 s, so the GIF loops without a jump.
// Frames render here (WebGL) and stream to a worker that encodes the GIF.
const GIF = { w: 960, h: 540, frames: 62, delay: 80, loop: 5 };
async function recordGif(signal, onProgress) {
  await loadCardFonts();
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const overlay = canvas(GIF.w, GIF.h);
  const ox = overlay.getContext('2d');
  ox.scale(GIF.w / LANDSCAPE.w, GIF.h / LANDSCAPE.h);
  drawLandscapeOverlay(ox);
  const fx = canvas(GIF.w, GIF.h).getContext('2d', { willReadFrequently: true });
  const shot = CARD_SHOTS[cardAngle.index]();
  const t0 = clock.elapsedTime;
  const worker = new Worker(new URL('./gif-worker.js', import.meta.url), { type: 'module' });
  try {
    const done = new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Recording cancelled', 'AbortError')), { once: true });
      worker.onmessage = ({ data }) => {
        if (data.error) reject(new Error(data.error));
        else if (data.gif) resolve(new Blob([data.gif], { type: 'image/gif' }));
        else onProgress(data.progress);
      };
      worker.onerror = e => { e.preventDefault(); reject(new Error('the GIF encoder could not load')); };
    });
    done.catch(() => {});
    worker.postMessage({ type: 'start', width: GIF.w, height: GIF.h, delay: GIF.delay, total: GIF.frames });
    let i = 0;
    while (i < GIF.frames && !signal.aborted) {
      // A few frames per task keeps the page responsive while recording.
      const batch = [];
      withShot(GIF.w, GIF.h, shot, render => {
        for (; batch.length < 4 && i < GIF.frames; i++) {
          render(t0 + (i * GIF.loop) / GIF.frames);
          fx.drawImage(renderer.domElement, 0, 0, GIF.w, GIF.h, 0, 0, GIF.w, GIF.h);
          fx.drawImage(overlay, 0, 0);
          batch.push(fx.getImageData(0, 0, GIF.w, GIF.h).data.buffer);
        }
      }, { shiftX: shot.centered ? 0 : LANDSCAPE.shiftX, grain: false });
      worker.postMessage({ type: 'frames', frames: batch }, batch);
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    worker.postMessage({ type: 'end' });
    return await done;
  } finally {
    worker.terminate();
  }
}

/* ---------- Share dialog ---------- */
const SHARE_FORMATS = {
  gif: { file: 'animated.gif', button: 'Download GIF', label: 'GIF' },
  landscape: { file: 'landscape.png', button: 'Download PNG', label: 'card' },
  portrait: { file: 'portrait.png', button: 'Download PNG', label: 'card' }
};
// Rendered cards per format, kept while the angle stays the same: { blob, angle }.
const share = { format: 'gif', files: {}, job: null };

const shareUrl = () => (demo ? `${location.origin}/` : `${location.origin}${cityPath(D.user.login, D.year)}`);
// Social posts link to the main site, where readers build their own city.
const SITE_URL = 'https://commit-city.azurewebsites.net';
const shareFileName = () => `${D.user.login}-commit-city-${D.year}-${SHARE_FORMATS[share.format].file}`;
const currentCard = () => { const f = share.files[share.format]; return f?.angle === cardAngle.index ? f.blob : null; };
const cardFile = blob => new File([blob], shareFileName(), { type: blob.type });

// The post that goes with the card. Not shown: the social buttons fill it in (or copy it) for the user.
// The numbers are already in the card, so the text only invites people to build their own city.
const postTitle = () => 'Commit City: your GitHub year, rebuilt as a neon cyberpunk skyline';
const postText = () => `🌆 Your GitHub year, rebuilt as a neon cyberpunk skyline.\n\nEvery day you code raises a tower in Commit City. Build yours, walk its rain-soaked streets, download the GIF and show it off with #CommitCity 👉 ${SITE_URL}\n\n#GitHubRewind #azurekid @GitHub @rogierdijkman`;

// Sites that take a prefilled post. Facebook only takes the link; Reddit a link and a title.
const SOCIAL = {
  x: { name: 'X', url: text => `https://x.com/intent/post?text=${encodeURIComponent(text)}` },
  linkedin: { name: 'LinkedIn', url: text => `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(text)}` },
  bluesky: { name: 'Bluesky', url: text => `https://bsky.app/intent/compose?text=${encodeURIComponent(text)}` },
  threads: { name: 'Threads', url: text => `https://www.threads.net/intent/post?text=${encodeURIComponent(text)}` },
  facebook: { name: 'Facebook', url: () => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(SITE_URL)}`, noText: true },
  reddit: { name: 'Reddit', url: () => `https://www.reddit.com/submit?url=${encodeURIComponent(SITE_URL)}&title=${encodeURIComponent(postTitle())}`, noText: true },
  whatsapp: { name: 'WhatsApp', url: text => `https://wa.me/?text=${encodeURIComponent(text)}` }
};
const touchDevice = matchMedia('(pointer: coarse)').matches;

// Share links can only carry text, never a file. So on phones the button hands the card and the text to the system
// share sheet (the X, LinkedIn, … apps attach it); on computers it opens the site's composer with the text filled in,
// and downloads the card at the same moment, ready to drop into the post.
function shareTo(event) {
  const site = SOCIAL[event.currentTarget.dataset.social];
  const blob = currentCard();
  const text = postText();
  if (blob && touchDevice && navigator.canShare?.({ files: [cardFile(blob)] })) {
    event.preventDefault();
    navigator.share({ files: [cardFile(blob)], text, title: 'Commit City' })
      .catch(e => { if (e.name !== 'AbortError') shareStatus(`Could not share: ${e.message}`); });
    return;
  }
  navigator.clipboard?.writeText(text).catch(() => {});
  if (!blob) { shareStatus(`Opening ${site.name}. The text is copied.`); return; }
  saveFile(blob);
  const what = SHARE_FORMATS[share.format].label;
  shareStatus(site.noText
    ? `${site.name} is opening, your ${what} is downloading and the post text is copied: drop the ${what} in and paste the text.`
    : `${site.name} is opening with the post filled in, and your ${what} is downloading: drag it into the post.`);
}

const shareStatus = text => { $('#share-status').textContent = text; };
function shareReady(ready) {
  $('#download-card').disabled = !ready;
  $('#native-share').disabled = !ready;
  $('#share .share-social').classList.toggle('waiting', !ready);
}

function showGif(blob) {
  const img = $('#card-gif');
  if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
  img.dataset.url = URL.createObjectURL(blob);
  img.src = img.dataset.url;
  img.hidden = false;
  $('#card').hidden = true;
}

const sizeLabel = blob => `${(blob.size / 1048576).toFixed(1)} MB`;

async function renderShare() {
  share.job?.abort();
  const job = share.job = new AbortController();
  const format = share.format;
  const angle = cardAngle.index;
  $('#share .share-body').dataset.format = format;
  $('#download-card').textContent = SHARE_FORMATS[format].button;
  $$('#share [name="card-format"]').forEach(r => { r.checked = r.value === format; });
  const rec = $('#card-rec');
  try {
    if (format === 'gif' && currentCard()) {
      showGif(currentCard());
      shareReady(true);
      shareStatus(`Animated GIF · ${sizeLabel(currentCard())}`);
      return;
    }
    $('#card-gif').hidden = true;
    $('#card').hidden = false;
    shareReady(false);
    shareStatus('Rendering…');
    await drawCard(format === 'portrait' ? 'portrait' : 'landscape');
    if (job.signal.aborted) return;
    if (format !== 'gif') {
      const blob = await new Promise(resolve => $('#card').toBlob(resolve, 'image/png'));
      if (job.signal.aborted) return;
      if (!blob) throw new Error('export failed');
      share.files[format] = { blob, angle };
      shareReady(true);
      shareStatus('');
      return;
    }
    if (!webgl) throw new Error('animation needs WebGL');
    rec.hidden = false;
    const progress = p => { rec.lastChild.textContent = ` ${Math.round(p * 100)}%`; shareStatus('Recording the city at night…'); };
    progress(0);
    const blob = await recordGif(job.signal, progress);
    share.files.gif = { blob, angle };
    showGif(blob);
    shareReady(true);
    shareStatus(`Animated GIF · ${sizeLabel(blob)}`);
  } catch (e) {
    if (!job.signal.aborted) shareStatus(`Could not render: ${e.message}`);
  } finally {
    if (share.job === job) rec.hidden = true;
  }
}

function openShare(trigger) {
  state.returnFocus = trigger || document.activeElement;
  setPlaying(false);
  cardAngle.index = 0;
  cardAngle.queue = [];
  const text = postText();
  $$('[data-social]').forEach(a => { a.href = SOCIAL[a.dataset.social].url(text); });
  $('#share').showModal();
  $('#share-close').focus();
  renderShare();
}

function saveFile(blob) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: shareFileName() });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function downloadCard() {
  const blob = currentCard();
  if (!blob) { shareStatus('Still rendering. Try again in a moment.'); return; }
  saveFile(blob);
  shareStatus('Saved. Check your downloads, then attach it to your post.');
}

// The system share sheet (phones, and some desktops): sends the card and the post text straight to an app.
const canShareFiles = () => {
  try { return Boolean(navigator.canShare?.({ files: [new File([''], 'card.gif', { type: 'image/gif' })] })); } catch { return false; }
};
async function nativeShare() {
  const blob = currentCard();
  if (!blob) return;
  try {
    await navigator.share({ files: [cardFile(blob)], text: postText(), title: 'Commit City' });
  } catch (e) {
    if (e.name !== 'AbortError') shareStatus(`Could not share: ${e.message}`);
  }
}

async function copyToClipboard(text, done) {
  try { await navigator.clipboard.writeText(text); shareStatus(done); }
  catch { shareStatus(text); }
}

/* ---------- Soundtrack ---------- */
// Music is on by default. Browsers only allow audio after a user gesture, so until then the button is "armed" and the
// first click, tap or key press anywhere starts the lobby loop. Muting is remembered.
const music = createMusic();
const MUSIC_PREF = 'rewind:music';
const musicWanted = () => $('#music')?.getAttribute('aria-pressed') === 'true';

function showMusic(on) {
  const btn = $('#music');
  if (!btn) return;
  btn.setAttribute('aria-pressed', String(on));
  btn.classList.toggle('armed', on && !music.running);
  btn.title = !on ? 'Music off (M)' : music.running ? 'Music on (M)' : 'Music on: click anywhere to start the sound (M)';
}

async function setMusic(on, { fromButton = false } = {}) {
  if (!$('#music')) return;
  if (fromButton) { try { localStorage.setItem(MUSIC_PREF, on ? 'on' : 'off'); } catch { /* storage unavailable */ } }
  showMusic(on);
  if (!on) { music.stop(); return; }
  await music.start({ fromButton }).catch(() => false);
  // Started (or unmuted) mid-tour: go straight to the current mission's bars, not the lobby loop.
  if (music.running && state.playing) cueTour();
  if (musicWanted()) showMusic(true);
}

// The music button and M. While the music is on but still waiting for the browser's first gesture ("armed"), the first
// press starts it instead of switching it off.
function toggleMusic() {
  const waiting = musicWanted() && !music.running;
  setMusic(waiting || !musicWanted(), { fromButton: true });
}

function armMusic() {
  const events = ['pointerdown', 'click', 'keydown', 'touchend'];
  const unlock = e => {
    if (music.running || !musicWanted() || e.target?.closest?.('#music') || /^(m|M|Escape)$/.test(e.key || '')) return;
    setMusic(true).then(() => { if (music.running) events.forEach(type => removeEventListener(type, unlock, true)); });
  };
  events.forEach(type => addEventListener(type, unlock, true));
}

// Starting the tour moves the music into the tour arrangement on the next bar line, and the mission clock waits for that
// downbeat, so every mission change lands on the beat.
function cueTour() {
  state.elapsed = -music.cue(Math.max(0, state.index - 1) * MISSION_BARS) * 1000;
}
function syncTourMusic() {
  if (!musicWanted()) return;
  if (music.running) cueTour();
  else setMusic(true);
}

/* ---------- Player dialog, phone layout ---------- */
function openPlayer(trigger) {
  state.returnFocus = trigger || document.activeElement;
  setPlaying(false);
  const dlg = $('#player');
  mountForms(dlg, { prefill: '' });
  dlg.showModal();
  dlg.querySelector('input[name="handle"]').focus();
}

function setIntel(visible) {
  document.body.classList.toggle('intel-hidden', !visible);
  $('#intel-toggle').setAttribute('aria-pressed', String(visible));
  updateScrollHints();
}

function updateScrollHints() {
  $$('#chapter, #widget, #stage').forEach(el => {
    const scrolls = /auto|scroll/.test(getComputedStyle(el).overflowY);
    el.classList.toggle('has-more', scrolls && el.scrollHeight - el.clientHeight - el.scrollTop > 4);
  });
}

function updateRotatePrompt() {
  let dismissed = false;
  try { dismissed = sessionStorage.getItem('rewind:portrait') === '1'; } catch { /* storage unavailable */ }
  $('#rotate').hidden = !(portraitPhoneQuery.matches && !dismissed);
}

async function goLandscape() {
  const btn = $('#go-landscape');
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    if (screen.orientation?.lock) await screen.orientation.lock('landscape');
  } catch {
    btn.textContent = 'Rotate your phone manually';
    btn.disabled = true;
  }
}

/* ---------- Boot ---------- */
async function main() {
  updateRotatePrompt();
  portraitPhoneQuery.addEventListener('change', updateRotatePrompt);
  $('#go-landscape').addEventListener('click', goLandscape);
  $('#stay-portrait').addEventListener('click', () => { try { sessionStorage.setItem('rewind:portrait', '1'); } catch { /* storage unavailable */ } updateRotatePrompt(); });
  $('#player-close').addEventListener('click', () => $('#player').close());
  setLoader('Jacking in…', 6, demo ? 'DEMO UPLINK' : `TARGET @${login.toUpperCase()} · ${year}`);
  const configLoaded = loadConfig();
  const statsLoaded = demo ? loadStats() : null;
  if (!demo) $('#loader-cancel').hidden = false;
  try {
    D = await acquireData(configLoaded);
  } catch (error) {
    await configLoaded;
    showMissing(error);
    showBackdrop();
    return;
  }
  await configLoaded;
  $('#loader-cancel').hidden = true;
  if (!D.calendar?.length) { showMissing(new Error(`No contribution data for @${login} in ${year}.`)); showBackdrop(); return; }
  login = D.user.login.toLowerCase();
  S = derive(D);
  setLoader('Decrypting shard…', 60, `SHARD ${login.toUpperCase()}-${year} DECRYPTED · ${fmt(D.total)} RECORDS`);
  await Promise.allSettled([document.fonts.load('60px Anton'), document.fonts.load('700 20px Rajdhani'), document.fonts.load('20px "Share Tech Mono"')]);
  avatarImg.src = `${D.user.avatar_url}${D.user.avatar_url.includes('?') ? '&' : '?'}s=220`;
  document.title = `@${D.user.login} · COMMIT CITY ${D.year}`;
  $('#user-chip').innerHTML = `<img src="${esc(D.user.avatar_url)}&s=72" alt=""><span>@${esc(D.user.login)}<small>${D.partialYear ? `${D.year} SO FAR` : D.year}</small></span>`;

  setLoader('Building megacity…', 75, `RAISING ${D.calendar.length} TOWERS · SPAWNING TRAFFIC · SEEDING RAIN`);
  try {
    buildScene(D, S);
  } catch (e) {
    console.warn('WebGL unavailable', e);
    webgl = false;
    document.body.classList.add('no-webgl');
  }

  await statsLoaded;
  CHAPTERS = buildChapters();
  CHAPTERS.forEach((ch, i) => {
    const b = document.createElement('button');
    b.setAttribute('aria-label', `${i === 0 ? 'Intro' : `Mission ${i}`}: ${ch.name}`);
    b.innerHTML = '<i></i>';
    b.addEventListener('click', () => { setPlaying(false); go(i); });
    $('#progress').append(b);
  });
  buildDashboard();
  renderHudStatus();
  setIntel(true);
  $('#intel-toggle').addEventListener('click', () => setIntel(document.body.classList.contains('intel-hidden')));
  $$('#chapter, #widget, #stage').forEach(el => el.addEventListener('scroll', updateScrollHints, { passive: true }));
  addEventListener('resize', updateScrollHints);
  $('#user-chip').addEventListener('click', e => openPlayer(e.currentTarget));

  $('#prev').addEventListener('click', () => { setPlaying(false); go(state.index - 1); });
  $('#next').addEventListener('click', () => { setPlaying(false); go(state.index + 1, { passed: true }); });
  $('#play').addEventListener('click', () => {
    if (state.exploring) setExplore(false);
    if (!state.playing && state.index === CHAPTERS.length - 1) go(0);
    if (!state.playing && state.index === 0) { go(1); }
    setPlaying(!state.playing);
    if (state.playing) syncTourMusic();
  });
  if (music.supported) {
    let pref = null;
    try { pref = localStorage.getItem(MUSIC_PREF); } catch { /* storage unavailable */ }
    showMusic(pref !== 'off');
    if (pref !== 'off') {
      armMusic();
      if (navigator.getAutoplayPolicy?.('audiocontext') === 'allowed') setMusic(true);
    }
    $('#music').addEventListener('click', toggleMusic);
  } else $('#music').remove();
  $('#explore-toggle').addEventListener('click', () => setExplore(!state.exploring));
  $('#explore-close').addEventListener('click', () => setExplore(false));
  $('#open-share').addEventListener('click', e => openShare(e.currentTarget));
  $('#share-close').addEventListener('click', () => $('#share').close());
  $('#share').addEventListener('close', () => { share.job?.abort(); state.returnFocus?.focus?.(); });
  $$('#share [name="card-format"]').forEach(radio => radio.addEventListener('change', () => { share.format = radio.value; renderShare(); }));
  $('#download-card').addEventListener('click', downloadCard);
  $('#native-share').hidden = !canShareFiles();
  $('#native-share').addEventListener('click', nativeShare);
  $('#rerender-card').addEventListener('click', () => { nextCardAngle(); renderShare(); });
  $$('[data-social]').forEach(a => a.addEventListener('click', shareTo));
  $('#copy-link').addEventListener('click', () => copyToClipboard(shareUrl(), 'Link copied.'));
  addEventListener('pointermove', onPointerMove);
  addEventListener('keydown', e => {
    if ($('#share').open || $('#player').open || e.target.closest('input, textarea, select')) return;
    if (e.key === 'ArrowRight') { setPlaying(false); go(state.index + 1, { passed: true }); }
    else if (e.key === 'ArrowLeft') { setPlaying(false); go(state.index - 1); }
    else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); setPlaying(!state.playing); if (state.playing) syncTourMusic(); }
    else if ((e.key === 'm' || e.key === 'M') && !e.metaKey && !e.ctrlKey && !e.altKey) toggleMusic();
    else if (e.key === 'Escape' && state.exploring) setExplore(false);
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) setPlaying(false); music.setHidden(document.hidden); });

  showChapter(0);
  if (webgl) {
    camera.position.set(0, 3, 210);
    cam.target.set(0, 15, -30);
    camera.lookAt(cam.target);
    flyTo({ ...CHAPTERS[0].shot(), lift: 0 });
    cam.dur = 4.5;
    setTimeout(() => { cam.dur = 2.6; }, 4600);
    animate();
  }
  setLoader('Uplink stable.', 100, 'ENTERING CITY');
  const notice = params.get('deleted') ? 'deleted' : params.get('error');
  if (params.get('claimed')) {
    toast('Your city is live and verified. Share the link or save your card.', 'ok');
    if (webgl && !demo) setTimeout(() => uploadPreview().catch(() => {}), 2500);
  }
  else if (NOTICES[notice]) toast(NOTICES[notice], notice === 'deleted' ? 'ok' : 'warn');
  if (params.has('claimed') || params.has('deleted') || params.has('error')) history.replaceState(null, '', location.pathname);
  setTimeout(() => $('#loader').classList.add('done'), 450);
}

// Behind an error panel ("City not built yet", "Player not found"), the demo city plays the starter screen's slow drift
// across the wet plaza, so the page never sits on a black screen.
async function showBackdrop() {
  try {
    const res = await fetch(DEMO.url);
    if (!res.ok) return;
    D = await res.json();
    S = derive(D);
    buildScene(D, S);
  } catch (e) {
    console.warn('Backdrop unavailable', e);
    return;
  }
  camera.position.set(0, 3, 210);
  cam.target.set(0, 15, -30);
  camera.lookAt(cam.target);
  flyTo({ pos: v3(0, 4.2, narrow() ? 168 : 128), target: v3(0, 0, -20), drift: 0.5, dolly: v3(0, 0.4, -8), lift: 0 });
  cam.dur = 4.5;
  animate();
}

main();
