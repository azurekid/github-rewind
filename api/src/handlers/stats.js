import { json } from '../lib/http.js';
import { defaultDeps } from './deps.js';

export const SCOREBOARD_SIZE = 10;
const CACHE_MS = 60_000;
// Per store, so tests with their own store never share a cached result.
const cache = new WeakMap();

// Each player appears once, with their best year: the scoreboard ranks the biggest committers.
export function summarize(cities) {
  const best = new Map();
  for (const city of cities) {
    const key = city.login.toLowerCase();
    const prev = best.get(key);
    if (!prev || city.commits > prev.commits || (city.commits === prev.commits && city.year > prev.year)) best.set(key, city);
  }
  const scoreboard = [...best.values()]
    .sort((a, b) => b.commits - a.commits || b.total - a.total || a.login.localeCompare(b.login))
    .slice(0, SCOREBOARD_SIZE)
    .map(({ login, year, commits, total, avatar }) => ({ login, year, commits, total, avatar }));
  return { cities: cities.length, players: best.size, scoreboard };
}

// GET /api/stats: how many cities have been built, and the top committers among their builders.
export async function getStats(req, ctx, deps = defaultDeps()) {
  const { store } = deps;
  const now = deps.now().getTime();
  let entry = cache.get(store);
  if (!entry || now - entry.at > CACHE_MS) {
    try {
      entry = { at: now, body: summarize(await store.listCities()) };
      cache.set(store, entry);
    } catch (error) {
      ctx.error?.(error);
      if (!entry) return json(503, { error: 'unavailable', message: 'City stats are unavailable right now.' });
    }
  }
  return json(200, entry.body, { 'Cache-Control': 'public, max-age=60' });
}
