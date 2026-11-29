/**
 * Deterministic round simulation, shared by the phone (feel) and the server (authority). Given a
 * schedule and the same keystrokes with the same timestamps, both sides reach the same state.
 *
 * Time model: each word moves along the straight segment spawn → ship, so its state is one
 * dimensional. Its distance to the ship at instant `t` is
 * `d(t) = distance − speed·(t − spawnAt)/1000 + KNOCKBACK·hits`, and its escape instant is
 * analytic: `escapeAt = ⌈spawnAt + 1000·(distance + KNOCKBACK·hits − HIT_RADIUS)/speed⌉`,
 * recomputed on every hit. All instants are integer milliseconds since the start of the round.
 *
 * `RoundState.time` is the only clock. It moves forward only through `advance` or `applyKey`.
 * Tie-breaks: a spawn and an escape at the same instant → spawn first; an escape at `escapeAt ≤ at`
 * is processed before a key at `at`; keys with equal `at` → application order; equal distance on
 * target lock → lowest schedule index.
 *
 * No wall clock, no randomness, no DOM here: everything is a parameter.
 */
import {
  COUNTDOWN_MS,
  HIT_RADIUS,
  IDLE_PULL_MS,
  KNOCKBACK,
  LEVEL_MULT,
  comboMultiplier,
  type Schedule,
  type ScheduledWord,
} from './schedule.js';

export type WordStatus = 'queued' | 'active' | 'destroyed' | 'escaped';

export interface WordState {
  index: number;
  status: WordStatus;
  /** Spawn instant; null while queued. */
  spawnAt: number | null;
  /** Correct letters typed so far. */
  hits: number;
  /** Instant at which the word reaches the ship if nothing else happens; null unless active. */
  escapeAt: number | null;
  /** Instant of the first correct letter. */
  firstKeyAt: number | null;
  /** Instant of the last correct letter. */
  lastKeyAt: number | null;
}

export interface RoundSummary {
  score: number;
  /** Words destroyed. */
  words: number;
  /** Words that reached the ship. */
  missed: number;
  hits: number;
  misses: number;
  /** 0 to 100; 100 when no letter was typed. */
  accuracy: number;
  bestCombo: number;
}

export interface RoundState {
  schedule: Schedule;
  /** Simulation clock, ms since round start. */
  time: number;
  /** Index of the next queued word. */
  nextSpawn: number;
  /** Instant of the next spawn; null when no word is queued. */
  nextSpawnAt: number | null;
  /** Instant at which the screen last became empty; null while a word is on screen. */
  emptiedAt: number | null;
  words: WordState[];
  /** Index of the locked word; null when no lock. */
  targetIndex: number | null;
  combo: number;
  bestCombo: number;
  hits: number;
  misses: number;
  score: number;
  /** Instant of the last letter key that was counted (hit or miss). */
  lastKeyAt: number | null;
  /** Instant at which the last word was resolved; null while the round runs. */
  finishedAt: number | null;
}

export type Phase = 'countdown' | 'playing' | 'over';

export type SimulationFact =
  | { kind: 'spawned'; index: number; at: number }
  | { kind: 'hit'; index: number; at: number; points: number }
  | { kind: 'miss'; at: number }
  | { kind: 'destroyed'; index: number; at: number; points: number; msPerLetter: number }
  | { kind: 'escaped'; index: number; at: number }
  | { kind: 'finished'; at: number; summary: RoundSummary };

/** Letter normalised for comparison: lower case, NFC (a + combining acute becomes the precomposed letter). */
export const letterOf = (raw: string): string => raw.normalize('NFC').toLowerCase();

export const isLetter = (ch: string): boolean => /^\p{L}$/u.test(ch);

const lettersOf = (word: string): string[] => Array.from(word);

export function createRound(schedule: Schedule): RoundState {
  const first = schedule.words[0];
  return {
    schedule,
    time: 0,
    nextSpawn: 0,
    nextSpawnAt: first ? first.gapMs : null,
    emptiedAt: null,
    words: schedule.words.map((w) => ({
      index: w.index,
      status: 'queued',
      spawnAt: null,
      hits: 0,
      escapeAt: null,
      firstKeyAt: null,
      lastKeyAt: null,
    })),
    targetIndex: null,
    combo: 0,
    bestCombo: 0,
    hits: 0,
    misses: 0,
    score: 0,
    lastKeyAt: null,
    finishedAt: first ? null : 0,
  };
}

/** Distance from the word to the ship at `at`, in world units (schedule distance while queued). */
export function distanceAt(word: WordState, scheduled: ScheduledWord, at: number): number {
  if (word.spawnAt === null) return scheduled.distance;
  return (
    scheduled.distance - (scheduled.speed * (at - word.spawnAt)) / 1000 + KNOCKBACK * word.hits
  );
}

/** First whole millisecond at which the word is within HIT_RADIUS of the ship. */
function escapeInstant(word: WordState, scheduled: ScheduledWord): number {
  const travel = scheduled.distance + KNOCKBACK * word.hits - HIT_RADIUS;
  return Math.ceil((word.spawnAt ?? 0) + (1000 * travel) / scheduled.speed);
}

export function phaseAt(state: RoundState, at: number): Phase {
  if (state.finishedAt !== null && at >= state.finishedAt) return 'over';
  return at < COUNTDOWN_MS ? 'countdown' : 'playing';
}

export function summaryOf(state: RoundState): RoundSummary {
  let words = 0;
  let missed = 0;
  for (const w of state.words) {
    if (w.status === 'destroyed') words += 1;
    else if (w.status === 'escaped') missed += 1;
  }
  const total = state.hits + state.misses;
  return {
    score: state.score,
    words,
    missed,
    hits: state.hits,
    misses: state.misses,
    accuracy: total ? Math.round((100 * state.hits) / total) : 100,
    bestCombo: state.bestCombo,
  };
}

const hasActive = (state: RoundState): boolean => state.words.some((w) => w.status === 'active');

/** Scheduled word at `index`; every index in `state.words` is valid by construction. */
function scheduledOf(state: RoundState, index: number): ScheduledWord {
  const scheduled = state.schedule.words[index];
  if (scheduled === undefined) throw new Error(`No scheduled word at index ${index}`);
  return scheduled;
}

function wordOf(state: RoundState, index: number): WordState {
  const word = state.words[index];
  if (word === undefined) throw new Error(`No word state at index ${index}`);
  return word;
}

/** Bookkeeping after a word leaves the screen: idle pull-forward of the next spawn, or the end. */
function afterWordLeft(state: RoundState, at: number, facts: SimulationFact[]): void {
  if (hasActive(state)) return;
  if (state.nextSpawnAt !== null) {
    state.emptiedAt = at;
    state.nextSpawnAt = Math.min(state.nextSpawnAt, at + IDLE_PULL_MS);
    return;
  }
  state.finishedAt = at;
  state.targetIndex = null;
  facts.push({ kind: 'finished', at, summary: summaryOf(state) });
}

function spawnNext(state: RoundState, at: number, facts: SimulationFact[]): void {
  const index = state.nextSpawn;
  const scheduled = scheduledOf(state, index);
  const word = wordOf(state, index);
  word.status = 'active';
  word.spawnAt = at;
  word.escapeAt = escapeInstant(word, scheduled);
  state.emptiedAt = null;
  state.nextSpawn = index + 1;
  const next = state.schedule.words[index + 1];
  state.nextSpawnAt = next ? at + next.gapMs : null;
  facts.push({ kind: 'spawned', index, at });
}

function escapeWord(state: RoundState, word: WordState, at: number, facts: SimulationFact[]): void {
  word.status = 'escaped';
  word.escapeAt = null;
  if (state.targetIndex === word.index) state.targetIndex = null;
  state.combo = 0;
  facts.push({ kind: 'escaped', index: word.index, at });
  afterWordLeft(state, at, facts);
}

/** Earliest pending escape (lowest index on ties), or null. */
function nextEscape(state: RoundState): WordState | null {
  let best: WordState | null = null;
  let bestAt = Infinity;
  for (const w of state.words) {
    if (w.status !== 'active' || w.escapeAt === null) continue;
    if (w.escapeAt < bestAt) {
      bestAt = w.escapeAt;
      best = w;
    }
  }
  return best;
}

/**
 * Moves the clock to `to`, processing every spawn and escape up to and including that instant in
 * chronological order. A `to` before the current time is a no-op.
 */
export function advance(state: RoundState, to: number): SimulationFact[] {
  const facts: SimulationFact[] = [];
  if (to <= state.time) return facts;
  while (state.finishedAt === null) {
    const spawnAt = state.nextSpawnAt;
    const escape = nextEscape(state);
    const escapeAt = escape?.escapeAt ?? null;
    const spawnDue = spawnAt !== null && spawnAt <= to;
    const escapeDue = escapeAt !== null && escapeAt <= to;
    if (spawnDue && (!escapeDue || spawnAt <= escapeAt)) {
      state.time = spawnAt;
      spawnNext(state, spawnAt, facts);
    } else if (escapeDue && escape) {
      state.time = escapeAt;
      escapeWord(state, escape, escapeAt, facts);
    } else {
      break;
    }
  }
  state.time = to;
  return facts;
}

/**
 * Applies one keystroke at instant `at` (precondition: `at ≥ state.time`; earlier keys are ignored).
 * The clock is advanced to `at` first, so escapes due by then happen before the key. Keys outside the
 * playing phase and non-letters are ignored silently; the facts of the advance are still returned.
 */
export function applyKey(state: RoundState, key: string, at: number): SimulationFact[] {
  if (at < state.time) return [];
  const facts = advance(state, at);
  if (phaseAt(state, at) !== 'playing') return facts;
  const ch = letterOf(key);
  if (!isLetter(ch)) return facts;

  let target = state.targetIndex === null ? null : (state.words[state.targetIndex] ?? null);
  if (target === null || target.status !== 'active') {
    target = null;
    let bestDistance = Infinity;
    for (const w of state.words) {
      if (w.status !== 'active') continue;
      const scheduled = scheduledOf(state, w.index);
      if (lettersOf(scheduled.word)[0] !== ch) continue;
      const d = distanceAt(w, scheduled, at);
      if (d < bestDistance) {
        bestDistance = d;
        target = w;
      }
    }
    if (target) state.targetIndex = target.index;
  } else if (lettersOf(scheduledOf(state, target.index).word)[target.hits] !== ch) {
    target = null;
  }

  state.lastKeyAt = at;
  if (target === null) {
    state.misses += 1;
    state.combo = 0;
    facts.push({ kind: 'miss', at });
    return facts;
  }

  const scheduled = scheduledOf(state, target.index);
  const letters = lettersOf(scheduled.word);
  const mult = comboMultiplier(state.combo) * LEVEL_MULT[scheduled.level];
  if (target.hits === 0) target.firstKeyAt = at;
  target.hits += 1;
  target.lastKeyAt = at;
  target.escapeAt = escapeInstant(target, scheduled);
  state.hits += 1;
  state.combo += 1;
  state.bestCombo = Math.max(state.bestCombo, state.combo);
  const points = Math.round(10 * mult);
  state.score += points;
  facts.push({ kind: 'hit', index: target.index, at, points });

  if (target.hits >= letters.length) {
    const bonus = Math.round(letters.length * 5 * mult);
    const elapsed = at - (target.firstKeyAt ?? at);
    const msPerLetter = Math.round(elapsed / Math.max(1, letters.length - 1));
    state.score += bonus;
    target.status = 'destroyed';
    target.escapeAt = null;
    state.targetIndex = null;
    facts.push({ kind: 'destroyed', index: target.index, at, points: bonus, msPerLetter });
    afterWordLeft(state, at, facts);
  }
  return facts;
}

/** Rebuilds a round from its accepted key log, optionally advancing the clock to `to` afterwards. */
export function replay(
  schedule: Schedule,
  keys: readonly (readonly [string, number])[],
  to?: number,
): RoundState {
  const state = createRound(schedule);
  for (const [key, at] of keys) applyKey(state, key, at);
  if (to !== undefined) advance(state, to);
  return state;
}
