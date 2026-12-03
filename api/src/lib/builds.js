// Tracks running builds: sign-in builds that keep going after the OAuth callback has redirected the browser to the
// city page, and anonymous builds. GET /api/rewind waits on a running build instead of starting another one.
// A finished build is dropped as soon as it has been stored, so the store (including opt-outs) is the source of truth
// afterwards; a failed one stays visible for a minute so the city page can still report the error.
const KEEP_FAILED_MS = 60_000;

export class BuildTracker {
  #jobs = new Map();

  static key(login, year) {
    return `${String(login).toLowerCase()}/${year}`;
  }

  start(login, year, run, { keepFailure = true } = {}) {
    const key = BuildTracker.key(login, year);
    const job = Promise.resolve().then(run);
    this.#jobs.set(key, job);
    const drop = () => { if (this.#jobs.get(key) === job) this.#jobs.delete(key); };
    job.then(drop, () => (keepFailure ? setTimeout(drop, KEEP_FAILED_MS).unref() : drop()));
    return job;
  }

  get(login, year) {
    return this.#jobs.get(BuildTracker.key(login, year)) ?? null;
  }

  // Waits for every tracked build of a login to settle, then forgets them. Removing a city calls this first,
  // so a sign-in build that is still running cannot store the city again after it was deleted.
  async settle(login) {
    const prefix = `${String(login).toLowerCase()}/`;
    const keys = [...this.#jobs.keys()].filter(key => key.startsWith(prefix));
    await Promise.allSettled(keys.map(key => this.#jobs.get(key)));
    for (const key of keys) this.#jobs.delete(key);
  }
}
