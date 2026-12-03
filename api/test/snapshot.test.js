import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSnapshot, yearRange } from '../src/lib/snapshot.js';

export function sampleQ1() {
  const repo = (nameWithOwner, count, { lang = null, isPrivate = false } = {}) => ({
    contributions: { totalCount: count },
    repository: { nameWithOwner, name: nameWithOwner.split('/')[1], isPrivate, owner: { login: nameWithOwner.split('/')[0] }, primaryLanguage: lang ? { name: lang } : null }
  });
  return {
    rateLimit: { cost: 3, remaining: 4990, resetAt: '2026-12-03T10:00:00Z' },
    owner: { __typename: 'User' },
    user: {
      id: 'U_1', login: 'OctoCat', name: 'Octo Cat', avatarUrl: 'https://avatars.githubusercontent.com/u/1', bio: 'hi', createdAt: '2011-01-25T18:44:36Z', url: 'https://github.com/OctoCat',
      followers: { totalCount: 42 },
      repositories: { totalCount: 8, nodes: [{ stargazerCount: 100, forkCount: 7 }, { stargazerCount: 5, forkCount: 1 }] },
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
    merged: { issueCount: 8 }, agent: { issueCount: 2 }, agentMerged: { issueCount: 1 }, ext: { issueCount: 4 }, extMerged: { issueCount: 3 }
  };
}

const commits = [
  { message: 'Add skyline\n\nCo-authored-by: Copilot <copilot@github.com>', authoredDate: '2026-01-02T23:15:00+01:00', repo: 'OctoCat/city' },
  { message: 'fix typo', authoredDate: '2026-01-05T09:00:00-08:00', repo: 'OctoCat/city' },
  { message: 'fix typo', authoredDate: '2026-01-06T09:30:00-08:00', repo: 'acme/engine' },
  { message: 'Merge pull request #1', authoredDate: '2026-01-07T10:00:00Z', repo: 'acme/engine' }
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
