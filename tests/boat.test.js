import { describe, it, expect } from 'vitest';
import {
  normalizeStats,
  getHullProfile,
  getBoatDimensions,
  createRng,
  hashString,
  LANTERN_LIGHT_COUNT,
} from '../src/boat/BoatBuilder.js';

const base = {
  login: 'octocat',
  totalCommits: 0,
  publicRepos: 0,
  totalStars: 0,
  followers: 0,
  following: 0,
  accountAge: 0,
};

describe('normalizeStats', () => {
  it('gives a minimal boat for an empty profile', () => {
    const n = normalizeStats(base);
    expect(n.hullScale).toBeCloseTo(0.4);
    expect(n.sailCount).toBe(1);
    expect(n.lanternCount).toBe(0);
    expect(n.crewCount).toBe(0);
    expect(n.fleetCount).toBe(0);
    expect(n.patina).toBe(0);
  });

  it('caps every component', () => {
    const n = normalizeStats({ ...base, totalCommits: 1e6, publicRepos: 1e4, totalStars: 1e6, followers: 1e6, following: 1e6, accountAge: 50 });
    expect(n.hullScale).toBeCloseTo(1.3);
    expect(n.sailCount).toBe(6);
    expect(n.lanternCount).toBe(10);
    expect(n.crewCount).toBe(8);
    expect(n.fleetCount).toBe(5);
    expect(n.patina).toBe(1);
  });

  it('seeds from the username, case-insensitively', () => {
    expect(normalizeStats({ ...base, login: 'OctoCat' }).seed).toBe(normalizeStats(base).seed);
    expect(normalizeStats({ ...base, login: 'other' }).seed).not.toBe(normalizeStats(base).seed);
  });
});

describe('seeded rng', () => {
  it('is deterministic per seed', () => {
    const a = createRng(hashString('octocat'));
    const b = createRng(hashString('octocat'));
    const seqA = Array.from({ length: 5 }, a);
    expect(Array.from({ length: 5 }, b)).toEqual(seqA);
    seqA.forEach((v) => {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    });
  });
});

describe('boat dimensions', () => {
  it('applies language multipliers to the whole boat, not just the hull', () => {
    const plain = getBoatDimensions(1, getHullProfile('Unknown'));
    const py = getBoatDimensions(1, getHullProfile('Python'));
    const js = getBoatDimensions(1, getHullProfile('TypeScript'));
    expect(py.length).toBeCloseTo(plain.length * 1.2);
    expect(js.width).toBeCloseTo(plain.width * 0.8);
  });

  it('uses a constant number of lantern lights', () => {
    expect(LANTERN_LIGHT_COUNT).toBeGreaterThan(0);
  });
});
