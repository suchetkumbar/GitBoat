import { describe, it, expect } from 'vitest';
import { isValidUsername, calculateBoatStats } from '../src/api/github.js';

const profile = {
  login: 'octocat',
  public_repos: 8,
  followers: 10,
  following: 3,
  avatar_url: 'https://avatars.githubusercontent.com/u/583231',
  created_at: '2016-01-01T00:00:00Z',
};

describe('isValidUsername', () => {
  it.each(['octocat', 'a', 'foo-bar', 'A1-b2-C3', 'x'.repeat(39)])('accepts %s', (u) => {
    expect(isValidUsername(u)).toBe(true);
  });
  it.each(['', '-foo', 'foo-', 'foo--bar', 'foo/repos', '../users', 'foo bar', 'x'.repeat(40), null])(
    'rejects %s',
    (u) => {
      expect(isValidUsername(u)).toBe(false);
    }
  );
});

describe('calculateBoatStats', () => {
  const repos = [
    { size: 1000, stargazers_count: 5, language: 'Rust', fork: false },
    { size: 200, stargazers_count: 2, language: 'Python', fork: false },
    { size: 9000, stargazers_count: 500, language: 'Python', fork: true },
  ];
  const now = new Date('2026-01-01T00:00:00Z');

  it('excludes forks from stars and language', () => {
    const stats = calculateBoatStats(profile, repos, 1234, now);
    expect(stats.totalStars).toBe(7);
    expect(stats.primaryLanguage).toBe('Rust');
  });

  it('uses the real commit count when available', () => {
    const stats = calculateBoatStats(profile, repos, 1234, now);
    expect(stats.totalCommits).toBe(1234);
    expect(stats.commitsEstimated).toBe(false);
  });

  it('falls back to an estimate and flags it', () => {
    const stats = calculateBoatStats(profile, repos, null, now);
    expect(stats.commitsEstimated).toBe(true);
    expect(stats.totalCommits).toBe(Math.max(8, Math.floor(1200 / 50)));
  });

  it('computes account age to one decimal', () => {
    expect(calculateBoatStats(profile, [], 0, now).accountAge).toBe(10);
  });

  it('carries the login through for seeding', () => {
    expect(calculateBoatStats(profile, [], 0, now).login).toBe('octocat');
  });

  it('handles users with no repos', () => {
    const stats = calculateBoatStats({ ...profile, public_repos: 0 }, [], null, now);
    expect(stats.totalStars).toBe(0);
    expect(stats.primaryLanguage).toBe('Unknown');
    expect(stats.totalCommits).toBe(0);
  });
});

describe('buildCommitQuery', () => {
  it("scopes commit search to the user's own repos (avoids fork duplicates)", async () => {
    const { buildCommitQuery } = await import('../src/api/github.js');
    expect(buildCommitQuery('torvalds')).toBe('author:torvalds user:torvalds');
  });
});
