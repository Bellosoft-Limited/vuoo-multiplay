/**
 * Deterministic word schedule of a round. The server draws a seed; from it, this module derives
 * the word list and, per word, its lane (`x`), speed and the gap that precedes its spawn. The
 * phone and the server build the same schedule from the same seed, so they only exchange
 * keystrokes (see simulation.ts).
 *
 * The world is fixed at 100 × 150 units with the ship at the bottom centre; words spawn just
 * above the top edge and move in a straight line towards the ship.
 *
 * PRNG consumption order (mulberry32 over the seed), which must never change once rounds are
 * in the wild:
 *   1. `pickMixed` draws the words (one draw per picked word, as in words.ts);
 *   2. for each word in schedule order, exactly three draws: `x`, `speed`, `gapMs` (the gap draw
 *      of the first word is consumed but ignored, because the first spawn is fixed).
 * Reordering the initials (`spreadInitials`) consumes nothing.
 */
import { mulberry32 } from './random.js';
import { pickMixed, type Level, type Repertoire } from './words.js';

export type { Level, Repertoire } from './words.js';

export const WORLD_W = 100;
export const WORLD_H = 150;
/** Ship position in world units. */
export const SHIP = { x: 50, y: 143 } as const;
/** Spawn row, just above the top edge. */
export const SPAWN_Y = -4;
/** A word closer than this to the ship has escaped. */
export const HIT_RADIUS = 5;
/** Units a word is pushed back on every correct letter. */
export const KNOCKBACK = 0.9;
/** Keys are ignored before this instant of the round. */
export const COUNTDOWN_MS = 2200;
/** Spawn instant of the first word. */
export const FIRST_SPAWN_MS = 2400;
/** With an empty screen, the next spawn is pulled to at most this long after the screen emptied. */
export const IDLE_PULL_MS = 400;
/** Speed (units/s) and gap between words (ms) at the start of a round. */
export const BASE_SPEED = 6;
export const BASE_GAP_MS = 2400;
/** Score multiplier by word level: a hard word is worth more. */
export const LEVEL_MULT: Record<Level, number> = { 1: 1, 2: 1.5, 3: 2 };

export interface ScheduledWord {
  /** Position in the schedule (spawn order). */
  index: number;
  word: string;
  level: Level;
  /** Spawn column in world units. */
  x: number;
  /** Units per second along the spawn → ship segment. */
  speed: number;
  /** Milliseconds between the previous spawn and this one (first word: FIRST_SPAWN_MS). */
  gapMs: number;
  /** Length of the spawn → ship segment in world units. */
  distance: number;
}

export interface Schedule {
  seed: number;
  wordsPerGame: number;
  words: readonly ScheduledWord[];
}

export interface ScheduleConfiguration {
  wordsPerGame: number;
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Length of the straight segment from the spawn column `x` to the ship (explicit sqrt). */
export function spawnDistance(x: number): number {
  const dx = x - SHIP.x;
  const dy = SPAWN_Y - SHIP.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Reorders the words so the same initial does not repeat within a 4-word window: at each step the
 * first of the next four words whose initial differs from the initials of the previous three placed
 * words is taken, or the first word when all four repeat. Static version of the legacy spawn rule
 * (a lock on the first letter stays unambiguous).
 */
export function spreadInitials(words: readonly string[]): string[] {
  const queue = [...words];
  const out: string[] = [];
  while (queue.length) {
    const taken = new Set(out.slice(-3).map((w) => w[0]));
    let index = queue.slice(0, 4).findIndex((w) => !taken.has(w[0]));
    if (index < 0) index = 0;
    const [word] = queue.splice(index, 1);
    if (word !== undefined) out.push(word);
  }
  return out;
}

export function buildSchedule(
  seed: number,
  config: ScheduleConfiguration,
  repertoire: Repertoire,
): Schedule {
  const random = mulberry32(seed);
  const count = config.wordsPerGame;
  const picked = spreadInitials(pickMixed(count, random, repertoire));
  const words = picked.map((word, index): ScheduledWord => {
    const len = Array.from(word).length;
    const progress = (index + 1) / count;
    const half = Math.min(30, len * 1.6 + 6);
    const x = half + random() * (WORLD_W - 2 * half);
    const lengthFactor = clamp(1.15 - 0.03 * len, 0.7, 1.1);
    const speed = BASE_SPEED * (1 + progress * 0.6) * (0.85 + 0.3 * random()) * lengthFactor;
    const gapDraw = random();
    // The legacy engine sets the gap right after spawning the previous word, with that word's
    // progress; the gap before this word therefore uses `index / count`.
    const gapProgress = index / count;
    const gapMs =
      index === 0
        ? FIRST_SPAWN_MS
        : Math.round(BASE_GAP_MS * (1 - gapProgress * 0.4) * (0.75 + 0.5 * gapDraw));
    return {
      index,
      word,
      level: repertoire.info.get(word)?.level ?? 1,
      x,
      speed,
      gapMs,
      distance: spawnDistance(x),
    };
  });
  return { seed, wordsPerGame: count, words };
}

/** Combo multiplier: +1 every 12 consecutive hits, up to ×5. */
export function comboMultiplier(combo: number): number {
  return 1 + Math.min(4, Math.floor(combo / 12));
}

/**
 * Upper bound of the score of a round, whatever order the words on screen are typed in. It is a
 * bound, not a reachable score: the words may be typed in any order, so the combo multiplier
 * (non-decreasing in the number of hits) is matched with the letter weights sorted ascending
 * (rearrangement inequality), ignoring that the letters of a word are contiguous. The last letter
 * of a word also carries its completion bonus, and every level-2 word may gain half a point from
 * the rounding of its bonus. Used by the tests to prove that a replayed score never exceeds a
 * perfect run.
 */
export function maxScore(schedule: Schedule): number {
  const weights: number[] = [];
  let halfRounded = 0;
  for (const word of schedule.words) {
    const len = Array.from(word.word).length;
    const levelMult = LEVEL_MULT[word.level];
    for (let i = 0; i < len - 1; i += 1) weights.push(10 * levelMult);
    weights.push(10 * levelMult + 5 * len * levelMult);
    if (word.level === 2) halfRounded += 1;
  }
  weights.sort((a, b) => a - b);
  let score = 0;
  weights.forEach((weight, index) => {
    score += weight * comboMultiplier(index);
  });
  return Math.ceil(score + 0.5 * halfRounded);
}
