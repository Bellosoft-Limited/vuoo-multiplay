/** Aggregated class statistics. Each kill adds to its categories and syllable patterns. */
export interface StatEntry {
  n: number;
  ms: number;
}

export interface RoundStats {
  kills: number;
  /** Sum of ms per letter over all kills (for the round average). */
  totalMs: number;
  categories: Record<string, StatEntry>;
  patterns: Record<string, StatEntry>;
  recent: { nick: string; word: string; ms: number }[];
}

const RECENT = 4;

export function emptyStats(): RoundStats {
  return { kills: 0, totalMs: 0, categories: {}, patterns: {}, recent: [] };
}

function bump(map: Record<string, StatEntry>, key: string, ms: number): void {
  const prev = map[key] ?? { n: 0, ms: 0 };
  map[key] = { n: prev.n + 1, ms: prev.ms + ms };
}

/** Adds one destroyed word. Returns a new object; the input is not mutated. */
export function addKill(
  stats: RoundStats,
  kill: {
    nick: string;
    word: string;
    categories: readonly string[];
    patterns: readonly string[];
    msPerLetter: number;
  },
): RoundStats {
  const categories = { ...stats.categories };
  const patterns = { ...stats.patterns };
  for (const c of kill.categories) bump(categories, c, kill.msPerLetter);
  // Every occurrence counts, so a pattern repeated within a word is added each time.
  for (const p of kill.patterns) bump(patterns, p, kill.msPerLetter);
  return {
    kills: stats.kills + 1,
    totalMs: stats.totalMs + kill.msPerLetter,
    categories,
    patterns,
    recent: [{ nick: kill.nick, word: kill.word, ms: kill.msPerLetter }, ...stats.recent].slice(
      0,
      RECENT,
    ),
  };
}

/** Average ms per letter of an entry, or of the whole round (total over kills). */
export function averageMs(entry: StatEntry | { totalMs: number; kills: number }): number {
  const n = 'n' in entry ? entry.n : entry.kills;
  const total = 'n' in entry ? entry.ms : entry.totalMs;
  return n ? Math.round(total / n) : 0;
}

export function rankedCategories(stats: RoundStats): { category: string; n: number; ms: number }[] {
  return Object.entries(stats.categories)
    .map(([category, e]) => ({ category, n: e.n, ms: averageMs(e) }))
    .sort((a, b) => b.n - a.n || a.ms - b.ms);
}

export function rankedPatterns(stats: RoundStats): { pattern: string; n: number; ms: number }[] {
  return Object.entries(stats.patterns)
    .map(([pattern, e]) => ({ pattern, n: e.n, ms: averageMs(e) }))
    .sort((a, b) => b.n - a.n);
}
