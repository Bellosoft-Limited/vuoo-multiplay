import { describe, expect, it } from 'vitest';

import { addKill, averageMs, emptyStats, rankedCategories, rankedPatterns } from './stats.js';

const kill = (
  nick: string,
  word: string,
  categories: string[],
  patterns: string[],
  ms: number,
) => ({
  nick,
  word,
  categories,
  patterns,
  msPerLetter: ms,
});

describe('stats', () => {
  it('sums categories and patterns and averages ms', () => {
    let s = emptyStats();
    s = addKill(s, kill('Ana', 'braco', ['cluster'], ['CCV', 'CV'], 200));
    s = addKill(s, kill('Bia', 'brinquedo', ['cluster'], ['CCV'], 300));
    expect(s.categories.cluster).toEqual({ n: 2, ms: 500 });
    expect(s.patterns.CCV).toEqual({ n: 2, ms: 500 });
    expect(averageMs(s)).toBe(250);
    expect(rankedCategories(s)[0]).toMatchObject({ category: 'cluster', n: 2, ms: 250 });
    expect(s.recent[0]?.nick).toBe('Bia');
  });

  it('counts every pattern occurrence', () => {
    const s = addKill(emptyStats(), kill('Ana', 'casa', ['simple'], ['CV', 'CV'], 100));
    expect(s.patterns.CV).toEqual({ n: 2, ms: 200 });
    expect(rankedPatterns(s)[0]).toMatchObject({ pattern: 'CV', n: 2, ms: 100 });
  });

  it('keeps the newest 4 first and does not mutate', () => {
    const base = emptyStats();
    let s = base;
    for (const nick of ['a', 'b', 'c', 'd', 'e']) s = addKill(s, kill(nick, 'w', [], [], 1));
    expect(s.recent.map((r) => r.nick)).toEqual(['e', 'd', 'c', 'b']);
    expect(base.kills).toBe(0);
    expect(averageMs(emptyStats())).toBe(0);
  });
});
