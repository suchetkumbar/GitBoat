/* ============================================
   GitBoat — Stat definitions & head-to-head comparison
   Pure functions: no DOM, no three.js (unit tested)
   ============================================ */

/** The six stats shown on the card, in display order, and the boat part each drives. */
export const STAT_DEFS = [
  { key: 'totalCommits', label: 'Commits', icon: '📏', partLabel: 'Hull', part: 'hull', boat: 'hull size' },
  { key: 'publicRepos', label: 'Repos', icon: '⛵', partLabel: 'Sails', part: 'sails', boat: 'number of sails' },
  { key: 'totalStars', label: 'Stars', icon: '⭐', partLabel: 'Lanterns', part: 'lanterns', boat: 'deck lanterns', title: 'Stars on non-fork repos' },
  { key: 'followers', label: 'Followers', icon: '👥', partLabel: 'Crew', part: 'crew', boat: 'crew members' },
  { key: 'following', label: 'Following', icon: '🚢', partLabel: 'Fleet', part: 'fleet', boat: 'fleet boats' },
  { key: 'accountAge', label: 'Account Age', suffix: 'y', icon: '📅', partLabel: 'Patina', part: 'hull', boat: 'hull patina' },
];

/**
 * Compare two stat sets row by row. Higher wins each row; equal values tie.
 * @returns {{ rows: Array<{def, a, b, winner: 'a'|'b'|'tie'}>, score: {a, b}, leader: 'a'|'b'|'tie' }}
 */
export function compareStats(statsA, statsB) {
  const score = { a: 0, b: 0 };
  const rows = STAT_DEFS.map((def) => {
    const a = Number(statsA[def.key]) || 0;
    const b = Number(statsB[def.key]) || 0;
    const winner = a > b ? 'a' : b > a ? 'b' : 'tie';
    if (winner !== 'tie') score[winner]++;
    return { def, a, b, winner };
  });
  const leader = score.a > score.b ? 'a' : score.b > score.a ? 'b' : 'tie';
  return { rows, score, leader };
}
