import { describe, it, expect } from 'vitest';
import { compareStats, STAT_DEFS } from '../src/compare.js';

const base = { totalCommits: 100, publicRepos: 10, totalStars: 5, followers: 3, following: 2, accountAge: 4.5 };

describe('compareStats', () => {
  it('produces one row per stat, in display order', () => {
    const { rows } = compareStats(base, base);
    expect(rows.map((r) => r.def.key)).toEqual(STAT_DEFS.map((d) => d.key));
  });

  it('awards each row to the higher value and ties equal ones', () => {
    const { rows, score, leader } = compareStats(base, { ...base, totalCommits: 50, totalStars: 9, accountAge: 4.5 });
    const winners = Object.fromEntries(rows.map((r) => [r.def.key, r.winner]));
    expect(winners.totalCommits).toBe('a');
    expect(winners.totalStars).toBe('b');
    expect(winners.accountAge).toBe('tie');
    expect(score).toEqual({ a: 1, b: 1 });
    expect(leader).toBe('tie');
  });

  it('picks the overall leader by rows won', () => {
    const { score, leader } = compareStats({ ...base, followers: 99, following: 99 }, base);
    expect(score).toEqual({ a: 2, b: 0 });
    expect(leader).toBe('a');
  });

  it('treats missing values as zero', () => {
    const { rows } = compareStats({}, base);
    expect(rows.every((r) => r.winner === 'b')).toBe(true);
  });
});
