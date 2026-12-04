import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapshot, yearRange, fetchRaw } from '../src/lib/snapshot.js';
import { graphql } from '../src/lib/github.js';

export function sampleQ1() {
  const repo = (nameWithOwner, count, { lang = null, isPrivate = false } = {}) => {
    const owner = nameWithOwner.split('/')[0];
    return {
    contributions: { totalCount: count },
    repository: { nameWithOwner, name: nameWithOwner.split('/')[1], isPrivate, owner: { __typename: owner === 'OctoCat' ? 'User' : 'Organization', login: owner, avatarUrl: `https://avatars.githubusercontent.com/${owner}` }, primaryLanguage: lang ? { name: lang } : null }
    };
  };
  return {
    rateLimit: { cost: 3, remaining: 4990, resetAt: '2026-12-03T10:00:00Z' },
    owner: { __typename: 'User' },
    user: {
      id: 'U_1', login: 'OctoCat', name: 'Octo Cat', avatarUrl: 'https://avatars.githubusercontent.com/u/1', bio: 'hi', createdAt: '2011-01-25T18:44:36Z', url: 'https://github.com/OctoCat',
      followers: { totalCount: 42 },
      repositories: { totalCount: 8, nodes: [{ name: 'city', stargazerCount: 100, forkCount: 7 }, { name: 'tiny', stargazerCount: 5, forkCount: 1 }] },
      contributionsCollection: {
        totalCommitContributions: 30, totalIssueContributions: 2, totalPullRequestContributions: 10, totalPullRequestReviewContributions: 4, restrictedContributionsCount: 3,
        contributionCalendar: {
          totalContributions: 49,
          weeks: [
            { contributionDays: [{ date: '2025-12-31', contributionCount: 9 }, { date: '2026-01-01', contributionCount: 5 }, { date: '2026-01-02', contributionCount: 7 }, { date: '2026-01-03', contributionCount: 0 }] },
            { contributionDays: [{ date: '2026-03-10', contributionCount: 37 }] }
          ]
        },
        commitContributionsByRepository: [
          repo('OctoCat/city', 20, { lang: 'TypeScript' }),
          repo('acme/engine', 6, { lang: 'Go' }),
          repo('OctoCat/secret', 4, { lang: 'Rust', isPrivate: true })
        ],
        pullRequestContributionsByRepository: [repo('acme/engine', 3), repo('other/docs', 1), repo('OctoCat/city', 6)]
      }
    },
    merged: { issueCount: 8 }, agent: { issueCount: 2 }, agentMerged: { issueCount: 1 }, ext: { issueCount: 4 }, extMerged: { issueCount: 3 },
    xOrgs: { organizations: { totalCount: 1, nodes: [{ login: 'acme', avatarUrl: 'https://avatars.githubusercontent.com/u/9' }] } },
    xFollowing: { following: { totalCount: 7 } },
    xSponsors: { sponsors: { totalCount: 2 } },
    xGists: { gists: { totalCount: 5 } },
    xStarred: { starredRepositories: { totalCount: 300 } },
    xAnswers: { repositoryDiscussionComments: { totalCount: 4 } },
    xFounded: {
      contributionsCollection: {
        totalRepositoryContributions: 3,
        repositoryContributions: {
          nodes: [
            { isRestricted: false, occurredAt: '2026-01-02T10:00:00Z', repository: { name: 'city', isPrivate: false, stargazerCount: 100, primaryLanguage: { name: 'TypeScript' } } },
            { isRestricted: false, occurredAt: '2026-02-01T10:00:00Z', repository: { name: 'secret-lab', isPrivate: true, stargazerCount: 0, primaryLanguage: null } },
            { isRestricted: true, occurredAt: '2026-02-02T10:00:00Z', repository: null }
          ]
        }
      }
    },
    xPopular: { contributionsCollection: { popularPullRequestContribution: { isRestricted: false, pullRequest: { title: 'Add neon rain', number: 12, url: 'https://github.com/acme/engine/pull/12', comments: { totalCount: 31 }, repository: { nameWithOwner: 'acme/engine', isPrivate: false } } } } }
  };
}

const commits = [
  { message: 'Add skyline\n\nCo-authored-by: Copilot <copilot@github.com>', authoredDate: '2026-01-02T23:15:00+01:00', repo: 'OctoCat/city', additions: 120, deletions: 10 },
  { message: 'fix typo', authoredDate: '2026-01-05T09:00:00-08:00', repo: 'OctoCat/city', additions: 1, deletions: 1 },
  { message: 'fix typo', authoredDate: '2026-01-06T09:30:00-08:00', repo: 'acme/engine', additions: 2, deletions: 2 },
  { message: 'Merge pull request #1', authoredDate: '2026-01-07T10:00:00Z', repo: 'acme/engine', additions: 0, deletions: 0 },
  { message: 'ship it', authoredDate: '2026-02-11T03:47:00+01:00', repo: 'acme/engine', additions: 7, deletions: 3 },
  { message: 'one more', authoredDate: '2026-02-12T01:05:00+01:00', repo: 'OctoCat/city', additions: 4, deletions: 0 }
];

test('buildSnapshot maps GraphQL data to the frontend shape', () => {
  const s = buildSnapshot({ q1: sampleQ1(), commits }, { year: 2026, now: new Date('2026-06-01T12:00:00Z') });
  assert.equal(s.user.login, 'OctoCat');
  assert.equal(s.calendar.length, 365, 'calendar is padded to the full year');
  assert.equal(s.calendar[0].date, '2026-01-01');
  assert.equal(s.total, 49);
  assert.equal(s.privateContributions, 3);
  assert.equal(s.activeDays, 3);
  assert.deepEqual(s.streak, { longest: 2, longestEnd: '2026-01-02', current: 0 });
  assert.equal(s.busiestDay.date, '2026-03-10');
  assert.equal(s.monthly[0], 12);
  assert.equal(s.partialYear, true);
  assert.equal(s.through, '2026-06-01');
  assert.deepEqual(s.counts, { prs: 10, prsMerged: 8, reviews: 4, issues: 2, commits: 30, agentPrs: 2, agentPrsMerged: 1 });
});

test('buildSnapshot never exposes private repository names', () => {
  const s = buildSnapshot({ q1: sampleQ1(), commits }, { year: 2026, now: new Date('2026-06-01T12:00:00Z') });
  const text = JSON.stringify(s);
  assert.equal(text.includes('secret'), false);
  assert.deepEqual(s.languages, [['TypeScript', 20], ['Go', 6]]);
});

test('buildSnapshot derives open-source and commit-sample insights', () => {
  const s = buildSnapshot({ q1: sampleQ1(), commits }, { year: 2026, now: new Date('2026-06-01T12:00:00Z') });
  assert.deepEqual(s.oss.externalRepos, ['acme/engine', 'other/docs']);
  assert.equal(s.oss.externalCommits, 6);
  assert.deepEqual(s.oss.topExternal, [['acme/engine', 9], ['other/docs', 1]]);
  assert.equal(s.oss.starsOwned, 105);
  assert.equal(s.ai.anyCommits, 1);
  assert.equal(s.ai.copilotCommits, 1);
  assert.equal(s.commitSample.hours[23], 1, 'hours use the author\'s local offset');
  assert.equal(s.commitSample.hours[9], 2);
  assert.deepEqual(s.commitSample.topMessages[0], ['fix typo', 2]);
  assert.equal(s.commitSample.topMessages.some(([m]) => m.startsWith('Merge')), false);
});

test('completed years are not partial and stop at Dec 31', () => {
  const s = buildSnapshot({ q1: sampleQ1(), commits: [] }, { year: 2026, now: new Date('2027-02-01T00:00:00Z') });
  assert.equal(s.partialYear, false);
  assert.equal(s.through, '2026-12-31');
});

test('yearRange clamps the current year to now', () => {
  const now = new Date('2026-06-01T12:00:00Z');
  assert.deepEqual(yearRange(2026, now), { from: '2026-01-01T00:00:00.000Z', to: '2026-06-01T12:00:00.000Z' });
  assert.equal(yearRange(2025, now).to, '2025-12-31T23:59:59.000Z');
});

test('buildSnapshot adds founded repos, landmark, popular PR, community and commit stats (public only)', () => {
  const s = buildSnapshot({ q1: sampleQ1(), commits }, { year: 2026, now: new Date('2026-06-01T12:00:00Z') });
  assert.deepEqual(s.founded, { count: 3, repos: [{ name: 'city', date: '2026-01-02', stars: 100, language: 'TypeScript' }] });
  assert.deepEqual(s.landmark, { name: 'city', stars: 100, forks: 7 });
  assert.deepEqual(s.popularPr, { title: 'Add neon rain', repo: 'acme/engine', number: 12, url: 'https://github.com/acme/engine/pull/12', comments: 31 });
  assert.deepEqual(s.commitSample.lines, { additions: 134, deletions: 16, commits: 6 });
  assert.deepEqual(s.commitSample.lastCall, { date: '2026-02-11', time: '03:47', repo: 'acme/engine' });
  assert.deepEqual(s.user.organizations, [
    { login: 'acme', avatar_url: 'https://avatars.githubusercontent.com/u/9' },
    { login: 'other', avatar_url: 'https://avatars.githubusercontent.com/other' }
  ]);
  assert.equal(s.oss.answers, 4);
  assert.equal(JSON.stringify(s).includes('secret-lab'), false);

  const q1 = sampleQ1();
  q1.xPopular.contributionsCollection.popularPullRequestContribution.pullRequest.repository.isPrivate = true;
  const withoutStats = buildSnapshot({ q1, commits: commits.map(({ additions, deletions, ...c }) => c) }, { year: 2026, now: new Date('2026-06-01T12:00:00Z') });
  assert.equal(withoutStats.popularPr, null);
  assert.equal(withoutStats.commitSample.lines, null);
});

// A fake GitHub that answers each query by its operation name. A handler returns a GraphQL body ({ data, errors }) or
// throws; `calls` records each operation in order, with the time it started.
function fakeGitHub(handlers) {
  const calls = [];
  const fetchImpl = async (url, { body }) => {
    const { query } = JSON.parse(body);
    const op = query.match(/^query (\w+)/)[1];
    calls.push({ op, query, at: Date.now() });
    const json = await handlers[op](query);
    return { ok: true, status: 200, json: async () => json };
  };
  return { fetchImpl, calls };
}
const split = q1 => {
  const core = { rateLimit: q1.rateLimit, owner: q1.owner, user: q1.user };
  const search = Object.fromEntries(['merged', 'agent', 'agentMerged', 'ext', 'extMerged'].map(k => [k, q1[k]]));
  const extras = Object.fromEntries(Object.keys(q1).filter(k => k.startsWith('x')).map(k => [k, q1[k]]));
  return { core, search, extras };
};
const history = (...nodes) => ({ data: { r0: { defaultBranchRef: { target: { history: { nodes } } } } } });
const denied = path => ({ type: 'FORBIDDEN', path, message: 'Resource not accessible by integration' });
const NOW = new Date('2026-06-01T12:00:00Z');
const github = (q1 = sampleQ1(), overrides = {}) => {
  const parts = split(q1);
  return fakeGitHub({
    RewindCore: () => ({ data: parts.core }),
    RewindSearch: () => ({ data: parts.search }),
    RewindExtras: () => ({ data: parts.extras }),
    Commits: () => ({ data: { r0: null, r1: null } }),
    CommitStats: () => ({ data: { r0: null } }),
    ...overrides
  });
};

test('fetchRaw asks for the details, searches and core profile at the same time', async () => {
  const slow = data => new Promise(resolve => setTimeout(() => resolve({ data }), 30));
  const parts = split(sampleQ1());
  const { fetchImpl, calls } = github(sampleQ1(), { RewindCore: () => slow(parts.core), RewindExtras: () => slow(parts.extras), RewindSearch: () => slow(parts.search) });
  const started = Date.now();
  const raw = await fetchRaw('token', 'OctoCat', 2026, { now: NOW, fetchImpl });
  assert.deepEqual(calls.slice(0, 3).map(c => c.op).sort(), ['RewindCore', 'RewindExtras', 'RewindSearch']);
  assert.ok(Date.now() - started < 85, 'the three 30 ms queries overlap');
  assert.equal(raw.q1.merged.issueCount, 8);
  assert.equal(raw.q1.xGists.gists.totalCount, 5);
  assert.ok(raw.timings.total >= 0);
});

test('diff stats are per repository and optional: a slow or failed one falls back to the plain messages', async () => {
  const { fetchImpl, calls } = github(sampleQ1(), {
    Commits: () => ({ data: { r0: history({ message: 'a', authoredDate: '2026-01-05T09:00:00Z' }).data.r0, r1: history({ message: 'b', authoredDate: '2026-01-06T09:00:00Z' }).data.r0 } }),
    CommitStats: query => {
      if (query.includes('"engine"')) throw new Error('GitHub timed out computing diffs');
      return history({ message: 'a', authoredDate: '2026-01-05T09:00:00Z', additions: 12, deletions: 3 });
    }
  });
  const raw = await fetchRaw('token', 'OctoCat', 2026, { now: NOW, fetchImpl });
  assert.equal(calls.filter(c => c.op === 'CommitStats').length, 2, 'one stats query per public repository');
  assert.deepEqual(raw.commits.map(c => [c.repo, c.additions ?? null]), [['OctoCat/city', 12], ['acme/engine', null]]);
});

test('a slow optional query does not fail the build', async () => {
  const { fetchImpl } = github(sampleQ1(), { RewindExtras: () => { throw new Error('socket hang up'); } });
  const s = buildSnapshot(await fetchRaw('token', 'OctoCat', 2026, { now: NOW, fetchImpl }), { year: 2026, now: NOW });
  assert.equal(s.total, 49);
  assert.equal(s.user.gists, null);
  assert.equal(s.counts.prsMerged, 8);
});

test('a stalled GitHub request times out instead of hanging', async () => {
  const fetchImpl = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  const keepAlive = setTimeout(() => {}, 1000); // AbortSignal.timeout doesn't keep the test process alive on its own
  await assert.rejects(graphql('token', 'query { viewer { login } }', {}, { fetchImpl, timeoutMs: 20 }), { code: 'timeout', status: 504 });
  clearTimeout(keepAlive);
});

test('details GitHub refuses are dropped, and the city is still built', async () => {
  const q1 = sampleQ1();
  for (const alias of ['xOrgs', 'xGists', 'xStarred', 'xAnswers', 'xFounded', 'xPopular']) q1[alias] = null;
  const { fetchImpl } = github(q1, { RewindExtras: () => ({ data: split(q1).extras, errors: [denied(['xGists', 'gists']), denied(['xOrgs', 'organizations'])] }) });
  const s = buildSnapshot(await fetchRaw('token', 'OctoCat', 2026, { now: NOW, fetchImpl }), { year: 2026, now: NOW });
  assert.equal(s.user.login, 'OctoCat');
  assert.equal(s.total, 49);
  assert.equal(s.founded, null);
  assert.equal(s.popularPr, null);
  assert.equal(s.user.gists, null);
  // Without memberships, crews still come from the organizations whose public repos the user worked in.
  assert.deepEqual(s.user.organizations.map(o => o.login), ['acme', 'other']);
});

test('only a missing account is reported as "not found"', async () => {
  const missing = github(sampleQ1(), { RewindCore: () => ({ data: { owner: null, user: null }, errors: [{ type: 'NOT_FOUND', path: ['user'], message: 'Could not resolve to a User' }] }) });
  await assert.rejects(fetchRaw('token', 'nobody', 2026, { now: NOW, fetchImpl: missing.fetchImpl }), { code: 'not-found' });
  const refused = github(sampleQ1(), { RewindCore: () => ({ data: { owner: { __typename: 'User' }, user: null }, errors: [denied(['user'])] }) });
  await assert.rejects(fetchRaw('token', 'OctoCat', 2026, { now: NOW, fetchImpl: refused.fetchImpl }), { code: 'upstream', message: /Resource not accessible by integration/ });
});

test('crews include organizations whose public repos the user worked in, members first', () => {
  const q1 = sampleQ1();
  const cc = q1.user.contributionsCollection;
  const repo = (nameWithOwner, count, isPrivate = false) => {
    const owner = nameWithOwner.split('/')[0];
    return { contributions: { totalCount: count }, repository: { nameWithOwner, isPrivate, owner: { __typename: 'Organization', login: owner, avatarUrl: `https://avatars.githubusercontent.com/${owner}` } } };
  };
  cc.pullRequestReviewContributionsByRepository = [repo('bigco/api', 12), repo('hidden/vault', 50, true)];
  cc.issueContributionsByRepository = [repo('newco/site', 1)];
  const s = buildSnapshot({ q1, commits: [] }, { year: 2026, now: new Date('2026-06-01T12:00:00Z') });
  // acme is a public membership, so it is listed first despite fewer contributions; private repos never count.
  assert.deepEqual(s.user.organizations.map(o => o.login), ['acme', 'bigco', 'other', 'newco']);
  assert.equal(s.user.orgCount, 4);
  assert.deepEqual(s.oss.externalRepos, ['acme/engine', 'bigco/api', 'newco/site', 'other/docs']);
  assert.equal(JSON.stringify(s).includes('hidden'), false);
});
