/**
 * Word classifier. A word is written with its syllable separation; from it come the
 * structure of each syllable, the orthographic categories and the level (1 to 3).
 * Syllable structure is counted by sound: consonant digraphs (ch, lh, nh, and qu/gu
 * before e/i) count as one consonant, and a leading h does not count.
 * Display labels live in the locale catalogs, not here.
 */

export type Level = 1 | 2 | 3;

export type Category =
  | 'simple'
  | 'consonant-cluster'
  | 'digraph-ch-lh-nh'
  | 'rr-ss'
  | 'qu-gu'
  | 'diphthong'
  | 'hiatus'
  | 'nasal-m-n'
  | 'tilde'
  | 'accent'
  | 'cedilla';

export type Pattern = string;

export interface WordInfo {
  word: string;
  syllables: string[];
  /** Structure of each syllable (CV, CCV...), in order. */
  patterns: Pattern[];
  categories: Category[];
  level: Level;
}

export interface Repertoire {
  words: readonly WordInfo[];
  info: ReadonlyMap<string, WordInfo>;
  byLevel: Record<Level, readonly string[]>;
}

export const CATEGORIES: readonly Category[] = [
  'simple',
  'consonant-cluster',
  'digraph-ch-lh-nh',
  'rr-ss',
  'qu-gu',
  'diphthong',
  'hiatus',
  'nasal-m-n',
  'tilde',
  'accent',
  'cedilla',
];

export const PATTERN_IDS: readonly Pattern[] = [
  'V',
  'CV',
  'VC',
  'CVC',
  'CCV',
  'CCVC',
  'VV',
  'CVV',
  'CVVC',
  'CCVV',
  'VVC',
];

const VOWELS = 'aeiouáéíóúâêôãõà';
const isVowel = (ch: string): boolean => VOWELS.includes(ch);
const CLUSTER = /^(br|cr|dr|fr|gr|pr|tr|vr|bl|cl|fl|gl|pl)/;

/** Structure of a syllable by sound (digraphs count as one consonant). */
export function syllablePattern(syllable: string): Pattern {
  let s = syllable.toLowerCase();
  s = s.replace(/^h/, '');
  s = s.replace(/ch|lh|nh/g, 'C');
  s = s.replace(/(q|g)u(?=[eiéíê])/g, 'C');
  let out = '';
  for (const ch of s) out += ch === 'C' ? 'C' : isVowel(ch) ? 'V' : 'C';
  return out;
}

export function classify(syllables: string[]): WordInfo {
  const word = syllables.join('');
  const patterns = syllables.map(syllablePattern);
  const cats = new Set<Category>();
  if (syllables.some((s) => CLUSTER.test(s))) cats.add('consonant-cluster');
  if (/ch|lh|nh/.test(word)) cats.add('digraph-ch-lh-nh');
  if (/rr|ss/.test(word)) cats.add('rr-ss');
  if (/(q|g)u[eiéíê]/.test(word)) cats.add('qu-gu');
  // Diphthong: two vowels in the same syllable (ignoring the silent u of que/qui/gue/gui).
  if (syllables.some((s) => /[aeiouáéíóúâêôãõ]{2}/.test(s.replace(/(q|g)u(?=[eiéíê])/g, 'C')))) {
    cats.add('diphthong');
  }
  for (const [i, current] of syllables.entries()) {
    const next = syllables[i + 1];
    if (next === undefined) break;
    const last = current.at(-1);
    const first = next[0];
    if (last !== undefined && first !== undefined && isVowel(last) && isVowel(first)) {
      cats.add('hiatus');
    }
  }
  if (syllables.some((s) => /[aeiou][mn]$/.test(s))) cats.add('nasal-m-n');
  if (/[ãõ]/.test(word)) cats.add('tilde');
  if (/[áéíóúâêôà]/.test(word)) cats.add('accent');
  if (word.includes('ç')) cats.add('cedilla');
  if (patterns.every((p) => p === 'CV' || p === 'V') && cats.size === 0) cats.add('simple');

  // Level: diphthong and hiatus weigh half a point, other categories one; 4+ syllables add one.
  let weight = 0;
  for (const c of cats)
    weight += c === 'simple' ? 0 : c === 'diphthong' || c === 'hiatus' ? 0.5 : 1;
  if (syllables.length >= 4) weight += 1;
  const level: Level = weight <= 0.5 ? 1 : weight <= 1.5 ? 2 : 3;
  return { word, syllables, patterns, categories: [...cats], level };
}

/** Builds a repertoire from whitespace-separated hyphenated words (NFC, deduplicated). */
export function buildRepertoire(syllableText: string): Repertoire {
  const seen = new Set<string>();
  const words: WordInfo[] = [];
  for (const raw of syllableText.split(/\s+/).filter(Boolean)) {
    const info = classify(raw.normalize('NFC').split('-'));
    if (seen.has(info.word)) continue;
    seen.add(info.word);
    words.push(info);
  }
  const of = (level: Level): string[] => words.filter((w) => w.level === level).map((w) => w.word);
  return {
    words,
    info: new Map(words.map((w) => [w.word, w])),
    byLevel: { 1: of(1), 2: of(2), 3: of(3) },
  };
}

/** `count` distinct words of the level (repeats only if the level has fewer than that). */
export function pickWords(
  level: Level,
  count: number,
  random: () => number,
  repertoire: Repertoire,
): string[] {
  const source = repertoire.byLevel[level];
  const pool = [...source];
  const out: string[] = [];
  while (out.length < count) {
    if (!pool.length) {
      if (!source.length) break;
      pool.push(...source);
    }
    const [word] = pool.splice(Math.floor(random() * pool.length), 1);
    if (word !== undefined) out.push(word);
  }
  return out;
}

/**
 * A round: `count` words drawn from the whole repertoire, a third per level, in ascending
 * level order (the round heats up gradually). No repeats.
 */
export function pickMixed(count: number, random: () => number, repertoire: Repertoire): string[] {
  const third = Math.ceil(count / 3);
  const perLevel: Record<Level, number> = { 1: third, 2: third, 3: count - 2 * third };
  return ([1, 2, 3] as const).flatMap((level) =>
    pickWords(level, perLevel[level], random, repertoire),
  );
}
