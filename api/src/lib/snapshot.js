import { graphql, GitHubError } from './github.js';

export const SCHEMA_VERSION = 4;
// GitHub's maximum for the *ContributionsByRepository connections.
const MAX_REPOS = 100;
// Crews shown on the card: public memberships first, then organizations whose public repos the user worked in.
const MAX_ORGS = 8;
const COMMIT_SAMPLE_REPOS = 10;
const AI_PATTERNS = {
  copilot: /co-authored-by:[^\n]*copilot|copilot-swe-agent|generated (?:by|with) (?:github )?copilot/i,
  claude: /co-authored-by:[^\n]*claude|generated with \[?claude/i,
  other: /co-authored-by:[^\n]*(?:cursor|codex|devin|gemini|aider|chatgpt)/i
};

const OWNER = 'owner { __typename login avatarUrl }';

// The core profile: everything the city needs. This is the shape that works with a GitHub App that has no permissions.
const CORE_FIELDS = `
  rateLimit { cost remaining resetAt }
  owner: repositoryOwner(login: $login) { __typename }
  user(login: $login) {
    id login name avatarUrl bio createdAt url
    followers { totalCount }
    repositories(ownerAffiliations: OWNER, privacy: PUBLIC, first: 100, orderBy: { field: STARGAZERS, direction: DESC }) {
      totalCount
      nodes { name stargazerCount forkCount }
    }
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions
      totalIssueContributions
      totalPullRequestContributions
      totalPullRequestReviewContributions
      restrictedContributionsCount
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
      commitContributionsByRepository(maxRepositories: ${MAX_REPOS}) {
        contributions { totalCount }
        repository { nameWithOwner name isPrivate ${OWNER} primaryLanguage { name } }
      }
      pullRequestContributionsByRepository(maxRepositories: ${MAX_REPOS}) {
        contributions { totalCount }
        repository { nameWithOwner isPrivate ${OWNER} }
      }
      pullRequestReviewContributionsByRepository(maxRepositories: ${MAX_REPOS}) {
        contributions { totalCount }
        repository { nameWithOwner isPrivate ${OWNER} }
      }
      issueContributionsByRepository(maxRepositories: ${MAX_REPOS}) {
        contributions { totalCount }
        repository { nameWithOwner isPrivate ${OWNER} }
      }
    }
  }`;

// Pull-request counts from GitHub search.
const SEARCH_FIELDS = `
  merged: search(query: $qMerged, type: ISSUE, first: 1) { issueCount }
  agent: search(query: $qAgent, type: ISSUE, first: 1) { issueCount }
  agentMerged: search(query: $qAgentMerged, type: ISSUE, first: 1) { issueCount }
  ext: search(query: $qExt, type: ISSUE, first: 1) { issueCount }
  extMerged: search(query: $qExtMerged, type: ISSUE, first: 1) { issueCount }`;

// Optional details, each under its own alias. GitHub may refuse some of them for a GitHub App without permissions; a
// refused field nulls only its own alias, so the city is still built.
const EXTRA_FIELDS = `
  xOrgs: user(login: $login) { organizations(first: 100) { totalCount nodes { login avatarUrl } } }
  xFollowing: user(login: $login) { following { totalCount } }
  xSponsors: user(login: $login) { sponsors { totalCount } }
  xGists: user(login: $login) { gists(privacy: PUBLIC) { totalCount } }
  xStarred: user(login: $login) { starredRepositories { totalCount } }
  xAnswers: user(login: $login) { repositoryDiscussionComments(onlyAnswers: true) { totalCount } }
  xFounded: user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      totalRepositoryContributions
      repositoryContributions(first: 25) {
        nodes { isRestricted occurredAt repository { name isPrivate stargazerCount primaryLanguage { name } } }
      }
    }
  }
  xPopular: user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      popularPullRequestContribution {
        isRestricted
        pullRequest { title number url comments { totalCount } repository { nameWithOwner isPrivate } }
      }
    }
  }`;

// Separate queries, so they run in parallel and a slow or refused part can't hold up or null the core profile.
export const CORE_QUERY = `query RewindCore($login: String!, $from: DateTime!, $to: DateTime!) {${CORE_FIELDS}\n}`;
export const EXTRAS_QUERY = `query RewindExtras($login: String!, $from: DateTime!, $to: DateTime!) {${EXTRA_FIELDS}\n}`;
export const SEARCH_QUERY = `query RewindSearch($qMerged: String!, $qAgent: String!, $qAgentMerged: String!, $qExt: String!, $qExtMerged: String!) {${SEARCH_FIELDS}\n}`;

// Commit messages for the sample, or (`stats`) messages with lines added/removed. GitHub computes diff stats per commit,
// which is slow on big histories, so those are fetched one repository at a time and are optional.
export function commitHistoryQuery(repos, { stats = false } = {}) {
  const fields = stats ? 'message authoredDate additions deletions' : 'message authoredDate';
  const parts = repos.map((r, i) => {
    const [owner, name] = r.nameWithOwner.split('/');
    return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) {
      defaultBranchRef { target { ... on Commit {
        history(first: ${r.take}, author: { id: $userId }, since: $since, until: $until) { nodes { ${fields} } }
      } } }
    }`;
  });
  return `query ${stats ? 'CommitStats' : 'Commits'}($userId: ID!, $since: GitTimestamp!, $until: GitTimestamp!) {\n${parts.join('\n')}\n}`;
}

export function yearRange(year, now = new Date()) {
  const from = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year, 11, 31, 23, 59, 59));
  const to = now < end ? now : end;
  return { from: from.toISOString(), to: to.toISOString() };
}

// Deadlines per request (ms). GitHub itself gives up on a query after about 10 s.
const TIMEOUT = { core: 20_000, details: 12_000, commits: 15_000, stats: 9_000 };
const nodesOf = (data, i) => data?.[`r${i}`]?.defaultBranchRef?.target?.history?.nodes ?? null;

export async function fetchRaw(token, login, year, { now = new Date(), fetchImpl } = {}) {
  const started = Date.now();
  const timings = {};
  const timed = (name, promise) => promise.finally(() => { timings[name] = Date.now() - started; });
  const { from, to } = yearRange(year, now);
  const span = `${year}-01-01..${year}-12-31`;
  const ask = (query, vars, timeoutMs) => graphql(token, query, vars, { fetchImpl, withErrors: true, timeoutMs });
  // Optional parts: a failure just leaves them out (rate limits are reported after the core query succeeded).
  const optional = promise => promise.catch(error => ({ failed: error }));

  const extras = timed('extras', optional(ask(EXTRAS_QUERY, { login, from, to }, TIMEOUT.details)));
  const searches = timed('search', optional(ask(SEARCH_QUERY, {
    qMerged: `author:${login} is:pr is:merged created:${span}`,
    qAgent: `is:pr author:app/copilot-swe-agent involves:${login} created:${span}`,
    qAgentMerged: `is:pr author:app/copilot-swe-agent involves:${login} is:merged created:${span}`,
    qExt: `author:${login} is:pr -user:${login} created:${span}`,
    qExtMerged: `author:${login} is:pr is:merged -user:${login} created:${span}`
  }, TIMEOUT.details)));

  const { data: q1, errors } = await timed('core', ask(CORE_QUERY, { login, from, to }, TIMEOUT.core));
  if (!q1?.user) {
    if (q1?.owner?.__typename === 'Organization') throw new GitHubError(`@${login} is an organization. Enter a personal GitHub handle.`, 404, 'org');
    // Only a missing account is "not found"; anything else (a refused field, a timeout) is reported as GitHub's error.
    if (!q1?.owner && errors.every(e => e.type === 'NOT_FOUND')) throw new GitHubError(`GitHub user “${login}” not found.`, 404, 'not-found');
    throw new GitHubError(`GitHub returned an error for @${login}: ${errors.find(e => e.type !== 'NOT_FOUND')?.message || 'no profile data'}`, 502, 'upstream');
  }

  const repos = q1.user.contributionsCollection.commitContributionsByRepository
    .filter(c => !c.repository.isPrivate)
    .slice(0, COMMIT_SAMPLE_REPOS)
    .map(c => ({ nameWithOwner: c.repository.nameWithOwner, take: Math.max(1, Math.min(100, c.contributions.totalCount)) }));
  let commits = [];
  if (repos.length) {
    const history = { userId: q1.user.id, since: from, until: to };
    // The commit sample only powers rhythm/AI insights; the city still works without it.
    const [messages, ...stats] = await timed('commits', Promise.all([
      optional(ask(commitHistoryQuery(repos), history, TIMEOUT.commits)),
      ...repos.map(r => optional(ask(commitHistoryQuery([r], { stats: true }), history, TIMEOUT.stats)))
    ]));
    commits = repos.flatMap((r, i) => {
      // Diff stats only count when GitHub answered completely; otherwise use the plain messages.
      const withStats = stats[i].failed || stats[i].errors.length ? null : nodesOf(stats[i].data, 0);
      return (withStats ?? (messages.failed ? null : nodesOf(messages.data, i)) ?? []).map(n => ({ ...n, repo: r.nameWithOwner }));
    });
  }

  const [x, found] = await Promise.all([extras, searches]);
  timings.total = Date.now() - started;
  return { q1: { ...(x.failed ? {} : x.data), ...(found.failed ? {} : found.data), ...q1 }, commits, rateLimit: q1.rateLimit, timings };
}

function calendarStats(calendar, today) {
  let longest = 0, run = 0, longestEnd = null;
  for (const d of calendar) {
    if (d.date > today) break;
    run = d.count > 0 ? run + 1 : 0;
    if (run > longest) { longest = run; longestEnd = d.date; }
  }
  let current = 0;
  for (const d of calendar.filter(c => c.date <= today).reverse()) {
    if (d.count > 0) current++;
    else if (current || d.date !== today) break;
  }
  const monthly = Array(12).fill(0);
  const weekdays = Array(7).fill(0);
  for (const d of calendar) {
    monthly[Number(d.date.slice(5, 7)) - 1] += d.count;
    weekdays[(new Date(`${d.date}T00:00:00Z`).getUTCDay() + 6) % 7] += d.count;
  }
  return {
    monthly,
    weekdays,
    busiestDay: calendar.reduce((b, d) => (d.count > (b?.count ?? -1) ? d : b), null),
    activeDays: calendar.filter(d => d.count > 0).length,
    streak: { longest, longestEnd, current }
  };
}

const sortDesc = m => [...m.entries()].sort((a, b) => b[1] - a[1]);
const inc = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);

export function buildSnapshot({ q1, commits = [] }, { year, now = new Date(), source = 'public', claimed = null } = {}) {
  const u = q1.user;
  const cc = u.contributionsCollection;
  const login = u.login;
  const isExternal = repo => repo.owner.login.toLowerCase() !== login.toLowerCase();
  const today = now.toISOString().slice(0, 10);
  const yearEnd = `${year}-12-31`;

  const byDate = new Map();
  for (const week of cc.contributionCalendar.weeks) {
    for (const day of week.contributionDays) if (day.date.startsWith(String(year))) byDate.set(day.date, day.contributionCount);
  }
  const calendar = [];
  for (let t = Date.UTC(year, 0, 1); t <= Date.UTC(year, 11, 31); t += 864e5) {
    const date = new Date(t).toISOString().slice(0, 10);
    calendar.push({ date, count: byDate.get(date) || 0 });
  }

  const publicOnly = list => (list || []).filter(c => !c.repository.isPrivate);
  const commitRepos = publicOnly(cc.commitContributionsByRepository);
  const prRepos = publicOnly(cc.pullRequestContributionsByRepository);
  // Reviews and issues are optional in older fixtures/snapshots; they widen "repos worked in" beyond commits and PRs.
  const otherRepos = [...publicOnly(cc.pullRequestReviewContributionsByRepository), ...publicOnly(cc.issueContributionsByRepository)];

  const languages = new Map();
  for (const c of commitRepos) if (c.repository.primaryLanguage) inc(languages, c.repository.primaryLanguage.name, c.contributions.totalCount);

  const hours = Array(24).fill(0);
  const weekdays = Array(7).fill(0);
  const messages = new Map();
  const ai = { copilot: 0, claude: 0, other: 0, any: 0 };
  const lines = { additions: 0, deletions: 0, commits: 0 };
  let lastCall = null;
  for (const c of commits) {
    // authoredDate keeps the author's UTC offset, so this is local wall-clock time.
    hours[Number(c.authoredDate.slice(11, 13))]++;
    weekdays[(new Date(`${c.authoredDate.slice(0, 10)}T00:00:00Z`).getUTCDay() + 6) % 7]++;
    const subject = c.message.split('\n')[0].trim().slice(0, 72);
    if (subject && !/^merge /i.test(subject)) inc(messages, subject);
    let matched = false;
    for (const [name, re] of Object.entries(AI_PATTERNS)) if (re.test(c.message)) { ai[name]++; matched = true; }
    if (matched) ai.any++;
    if (typeof c.additions === 'number') { lines.additions += c.additions; lines.deletions += c.deletions || 0; lines.commits++; }
    // "Last call": the latest wall-clock commit between midnight and 05:00.
    const minute = Number(c.authoredDate.slice(11, 13)) * 60 + Number(c.authoredDate.slice(14, 16));
    if (minute < 300 && (!lastCall || minute > lastCall.minute)) lastCall = { minute, date: c.authoredDate.slice(0, 10), time: c.authoredDate.slice(11, 16), repo: c.repo };
  }

  const external = new Map();
  let externalCommits = 0;
  for (const c of commitRepos.filter(c => isExternal(c.repository))) {
    inc(external, c.repository.nameWithOwner, c.contributions.totalCount);
    externalCommits += c.contributions.totalCount;
  }
  for (const c of [...prRepos, ...otherRepos].filter(c => isExternal(c.repository))) inc(external, c.repository.nameWithOwner, c.contributions.totalCount);
  const orgs = crews(q1.xOrgs?.organizations, [...commitRepos, ...prRepos, ...otherRepos]);

  const agentPrs = q1.agent?.issueCount ?? 0;
  const agentPrsMerged = q1.agentMerged?.issueCount ?? 0;
  const repoNodes = u.repositories.nodes || [];
  // Optional details live under their own aliases (see EXTRA_FIELDS); any of them may be null.
  const built = q1.xFounded?.contributionsCollection;
  const founded = built && (built.repositoryContributions?.nodes || [])
    .filter(n => !n.isRestricted && n.repository && !n.repository.isPrivate)
    .map(n => ({ name: n.repository.name, date: n.occurredAt.slice(0, 10), stars: n.repository.stargazerCount, language: n.repository.primaryLanguage?.name || null }));
  const popular = q1.xPopular?.contributionsCollection?.popularPullRequestContribution;
  const popularPr = popular && !popular.isRestricted && popular.pullRequest && !popular.pullRequest.repository.isPrivate ? popular.pullRequest : null;

  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: now.toISOString(),
    source,
    claimed,
    year,
    partialYear: today < yearEnd,
    through: today < yearEnd ? today : yearEnd,
    user: {
      login,
      name: u.name,
      avatar_url: u.avatarUrl,
      bio: u.bio,
      followers: u.followers.totalCount,
      following: q1.xFollowing?.following?.totalCount ?? null,
      public_repos: u.repositories.totalCount,
      created_at: u.createdAt,
      html_url: u.url,
      organizations: orgs.list,
      orgCount: orgs.count,
      sponsors: q1.xSponsors?.sponsors?.totalCount ?? null,
      gists: q1.xGists?.gists?.totalCount ?? null,
      starred: q1.xStarred?.starredRepositories?.totalCount ?? null
    },
    calendar,
    total: cc.contributionCalendar.totalContributions,
    privateContributions: cc.restrictedContributionsCount,
    ...calendarStats(calendar, today),
    counts: {
      prs: cc.totalPullRequestContributions,
      prsMerged: q1.merged?.issueCount ?? 0,
      reviews: cc.totalPullRequestReviewContributions,
      issues: cc.totalIssueContributions,
      commits: cc.totalCommitContributions,
      agentPrs,
      agentPrsMerged
    },
    commitSample: {
      size: commits.length,
      hours,
      weekdays,
      topMessages: sortDesc(messages).slice(0, 6),
      topRepos: commitRepos.slice(0, 6).map(c => [c.repository.nameWithOwner, c.contributions.totalCount]),
      lines: lines.commits ? lines : null,
      lastCall: lastCall && { date: lastCall.date, time: lastCall.time, repo: lastCall.repo }
    },
    founded: founded ? { count: built.totalRepositoryContributions ?? founded.length, repos: founded } : null,
    landmark: repoNodes[0]?.stargazerCount ? { name: repoNodes[0].name, stars: repoNodes[0].stargazerCount, forks: repoNodes[0].forkCount } : null,
    popularPr: popularPr && { title: popularPr.title.slice(0, 140), repo: popularPr.repository.nameWithOwner, number: popularPr.number, url: popularPr.url, comments: popularPr.comments.totalCount },
    languages: sortDesc(languages).slice(0, 6),
    ai: { sampled: commits.length, copilotCommits: ai.copilot, claudeCommits: ai.claude, otherCommits: ai.other, anyCommits: ai.any, agentPrs, agentPrsMerged },
    oss: {
      externalRepos: [...external.keys()].sort(),
      externalPrs: q1.ext?.issueCount ?? 0,
      externalPrsMerged: q1.extMerged?.issueCount ?? 0,
      externalCommits,
      topExternal: sortDesc(external).slice(0, 6),
      starsOwned: repoNodes.reduce((a, r) => a + r.stargazerCount, 0),
      forksOwned: repoNodes.reduce((a, r) => a + r.forkCount, 0),
      answers: q1.xAnswers?.repositoryDiscussionComments?.totalCount ?? 0
    }
  };
}

// Organizations the user is a public member of, plus those whose public repositories they contributed to this year
// (commits, PRs, reviews or issues), busiest first. Memberships the user keeps private stay out of it.
function crews(memberships, contributed) {
  const orgs = new Map();
  for (const o of memberships?.nodes || []) orgs.set(o.login.toLowerCase(), { login: o.login, avatar_url: o.avatarUrl, member: true, n: 0 });
  for (const c of contributed) {
    const o = c.repository.owner;
    if (o.__typename !== 'Organization') continue;
    const key = o.login.toLowerCase();
    if (!orgs.has(key)) orgs.set(key, { login: o.login, avatar_url: o.avatarUrl, member: false, n: 0 });
    orgs.get(key).n += c.contributions.totalCount;
  }
  const ranked = [...orgs.values()].sort((a, b) => b.member - a.member || b.n - a.n);
  // Public memberships beyond the first page are counted but not listed.
  const unlistedMembers = Math.max(0, (memberships?.totalCount ?? 0) - (memberships?.nodes?.length ?? 0));
  return { list: ranked.slice(0, MAX_ORGS).map(o => ({ login: o.login, avatar_url: o.avatar_url })), count: ranked.length + unlistedMembers };
}

export async function buildRewind(token, login, year, opts = {}) {
  const raw = await fetchRaw(token, login, year, opts);
  return { data: buildSnapshot(raw, { year, ...opts }), rateLimit: raw.rateLimit, timings: raw.timings };
}
