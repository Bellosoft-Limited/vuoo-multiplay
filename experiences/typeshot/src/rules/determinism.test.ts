/**
 * Adversarial determinism audit of the rules library. Every test here is property-style: seeded
 * loops (mulberry32 only) over many schedules and random key timelines, checking invariants that
 * the phone/server replay contract depends on rather than single hand-picked cases.
 */
import { describe, expect, it } from 'vitest';

import { PT_BR_REPERTOIRE } from '../content/pt-br-words.js';
import { mulberry32 } from './random.js';
import {
  COUNTDOWN_MS,
  FIRST_SPAWN_MS,
  HIT_RADIUS,
  IDLE_PULL_MS,
  LEVEL_MULT,
  WORLD_W,
  buildSchedule,
  comboMultiplier,
  maxScore,
  spawnDistance,
  type Level,
  type Schedule,
  type ScheduledWord,
} from './schedule.js';
import {
  advance,
  applyKey,
  createRound,
  distanceAt,
  replay,
  summaryOf,
  type RoundState,
  type SimulationFact,
} from './simulation.js';
import { pickMixed } from './words.js';

type Key = readonly [string, number];

const SEEDS = 40;
const LETTERS = Array.from('abcdefghijklmnopqrstuvwxyzáéíóúâêôãõç');

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('Expected a value');
  return value;
}

const letters = (word: string): string[] => Array.from(word);

const pick = <T>(rng: () => number, list: readonly T[]): T =>
  must(list[Math.floor(rng() * list.length)]);

function schedules(count: number, wordsPerGame = 20): Schedule[] {
  return Array.from({ length: count }, (_, i) =>
    buildSchedule(1000 + i * 7919, { wordsPerGame }, PT_BR_REPERTOIRE),
  );
}

interface FixedWord {
  word: string;
  level?: Level;
  x?: number;
  speed?: number;
  gapMs?: number;
}

function fixedSchedule(words: FixedWord[]): Schedule {
  return {
    seed: 0,
    wordsPerGame: words.length,
    words: words.map((w, index): ScheduledWord => {
      const x = w.x ?? 50;
      return {
        index,
        word: w.word,
        level: w.level ?? 1,
        x,
        speed: w.speed ?? 1,
        gapMs: w.gapMs ?? (index === 0 ? FIRST_SPAWN_MS : 0),
        distance: spawnDistance(x),
      };
    }),
  };
}

/**
 * A random player of varying skill: mostly types the next letter of the locked word, sometimes
 * the first letter of another word on screen, sometimes garbage; gaps between keys range from
 * the same millisecond to several seconds. Returns the timeline (non-decreasing `at`).
 */
function randomTimeline(schedule: Schedule, rng: () => number): Key[] {
  const state = createRound(schedule);
  const keys: Key[] = [];
  let at = Math.floor(rng() * 3000);
  while (state.finishedAt === null && at < 400_000) {
    advance(state, at);
    const active = state.words.filter((w) => w.status === 'active');
    const locked = state.targetIndex === null ? undefined : state.words[state.targetIndex];
    const roll = rng();
    let key: string;
    if (locked && locked.status === 'active' && roll < 0.75) {
      key = must(letters(must(schedule.words[locked.index]).word)[locked.hits]);
    } else if (active.length && roll < 0.9) {
      const word = pick(rng, active);
      key = must(letters(must(schedule.words[word.index]).word)[word.hits]);
    } else {
      key = pick(rng, LETTERS);
    }
    keys.push([key, at]);
    applyKey(state, key, at);
    const gap = rng();
    at +=
      gap < 0.05
        ? 0
        : gap < 0.15
          ? 1 + Math.floor(rng() * 30)
          : gap < 0.9
            ? 30 + Math.floor(rng() * 400)
            : 1500 + Math.floor(rng() * 6000);
  }
  return keys;
}

function timelines(rngSeed: number): { schedule: Schedule; keys: Key[] }[] {
  const rng = mulberry32(rngSeed);
  return schedules(SEEDS).map((schedule) => ({ schedule, keys: randomTimeline(schedule, rng) }));
}

/** Structural invariants that must hold after every operation. */
function checkInvariants(state: RoundState, label: string): void {
  const n = state.schedule.words.length;
  const ints = [
    state.time,
    state.nextSpawnAt,
    state.emptiedAt,
    state.finishedAt,
    state.lastKeyAt,
    ...state.words.flatMap((w) => [w.spawnAt, w.escapeAt, w.firstKeyAt, w.lastKeyAt]),
  ];
  for (const v of ints) {
    if (v !== null) expect(Number.isInteger(v), `${label}: non-integer instant ${v}`).toBe(true);
  }
  let active = 0;
  let hits = 0;
  for (const w of state.words) {
    hits += w.hits;
    if (w.status === 'active') {
      active += 1;
      expect(w.spawnAt, label).not.toBeNull();
      expect(must(w.escapeAt), `${label}: escapeAt must be after the clock`).toBeGreaterThan(
        state.time,
      );
    } else if (w.status === 'queued') {
      expect(w.spawnAt, label).toBeNull();
      expect(w.escapeAt, label).toBeNull();
      expect(w.hits, label).toBe(0);
    } else {
      expect(w.escapeAt, label).toBeNull();
    }
  }
  expect(state.hits, `${label}: hits must equal the sum of word hits`).toBe(hits);
  expect(state.combo, label).toBeLessThanOrEqual(state.bestCombo);
  expect(state.nextSpawnAt === null, label).toBe(state.nextSpawn === n);
  if (state.nextSpawnAt !== null) {
    expect(state.nextSpawnAt, `${label}: next spawn must be after the clock`).toBeGreaterThan(
      state.time,
    );
  }
  if (state.emptiedAt !== null) {
    expect(active, `${label}: emptiedAt set with a word on screen`).toBe(0);
    expect(state.nextSpawnAt, label).not.toBeNull();
    expect(must(state.nextSpawnAt), label).toBeLessThanOrEqual(state.emptiedAt + IDLE_PULL_MS);
  }
  if (state.targetIndex !== null) {
    expect(must(state.words[state.targetIndex]).status, label).toBe('active');
  }
  if (state.finishedAt !== null) {
    expect(active, label).toBe(0);
    expect(state.nextSpawnAt, label).toBeNull();
    expect(state.finishedAt, label).toBeLessThanOrEqual(state.time);
    expect(state.targetIndex, label).toBeNull();
  }
}

/** Independent tally of score, counters and accuracy from the facts alone (legacy formulas). */
function tally(schedule: Schedule, facts: SimulationFact[]) {
  let combo = 0;
  let bestCombo = 0;
  let score = 0;
  let hits = 0;
  let misses = 0;
  let words = 0;
  let missed = 0;
  let lastMult = 1;
  for (const f of facts) {
    if (f.kind === 'hit') {
      const level = must(schedule.words[f.index]).level;
      lastMult = comboMultiplier(combo) * LEVEL_MULT[level];
      expect(f.points).toBe(Math.round(10 * lastMult));
      score += f.points;
      hits += 1;
      combo += 1;
      bestCombo = Math.max(bestCombo, combo);
    } else if (f.kind === 'miss') {
      misses += 1;
      combo = 0;
    } else if (f.kind === 'destroyed') {
      const len = letters(must(schedule.words[f.index]).word).length;
      expect(f.points).toBe(Math.round(len * 5 * lastMult));
      score += f.points;
      words += 1;
    } else if (f.kind === 'escaped') {
      missed += 1;
      combo = 0;
    }
  }
  const total = hits + misses;
  return {
    score,
    words,
    missed,
    hits,
    misses,
    accuracy: total ? Math.round((100 * hits) / total) : 100,
    bestCombo,
  };
}

describe('schedule determinism', () => {
  it('rebuilds bit-identical schedules and consumes the PRNG exactly as documented', () => {
    for (const seed of [0, 1, 2 ** 31, 2 ** 32 - 1, 123_456_789]) {
      for (const wordsPerGame of [5, 20, 40]) {
        const a = buildSchedule(seed, { wordsPerGame }, PT_BR_REPERTOIRE);
        const b = buildSchedule(seed, { wordsPerGame }, PT_BR_REPERTOIRE);
        expect(a).toStrictEqual(b);
        // Replicate the documented draw order: pickMixed, then x, speed, gap per word.
        const rng = mulberry32(seed);
        pickMixed(wordsPerGame, rng, PT_BR_REPERTOIRE);
        for (const w of a.words) {
          const len = letters(w.word).length;
          const half = Math.min(30, len * 1.6 + 6);
          expect(w.x).toBe(half + rng() * (WORLD_W - 2 * half));
          const progress = (w.index + 1) / wordsPerGame;
          const lengthFactor = Math.min(1.1, Math.max(0.7, 1.15 - 0.03 * len));
          expect(w.speed).toBe(6 * (1 + progress * 0.6) * (0.85 + 0.3 * rng()) * lengthFactor);
          const gapDraw = rng();
          const gapProgress = w.index / wordsPerGame;
          expect(w.gapMs).toBe(
            w.index === 0
              ? FIRST_SPAWN_MS
              : Math.round(2400 * (1 - gapProgress * 0.4) * (0.75 + 0.5 * gapDraw)),
          );
          expect(Number.isFinite(w.distance)).toBe(true);
          expect(w.speed).toBeGreaterThan(0);
        }
      }
    }
  });

  it('treats the seed as a 32-bit unsigned integer', () => {
    const take = (seed: number) => Array.from({ length: 5 }, mulberry32(seed));
    expect(take(2 ** 32)).toEqual(take(0));
    expect(take(-1)).toEqual(take(2 ** 32 - 1));
    expect(take(1)).not.toEqual(take(0));
  });
});

describe('replay equivalence', () => {
  it('reaches the same state and facts under any batching and intermediate advances', () => {
    const rng = mulberry32(99);
    for (const { schedule, keys } of timelines(7)) {
      const reference = createRound(schedule);
      const referenceFacts: SimulationFact[] = [];
      for (const [key, at] of keys) {
        referenceFacts.push(...applyKey(reference, key, at));
        checkInvariants(reference, `seed ${schedule.seed} at ${at}`);
      }
      expect(replay(schedule, keys)).toStrictEqual(reference);

      // Random chunking with random advances between chunks, never past the next key.
      const chunked = createRound(schedule);
      const chunkedFacts: SimulationFact[] = [];
      let i = 0;
      while (i < keys.length) {
        const size = 1 + Math.floor(rng() * 16);
        const chunk = keys.slice(i, i + size);
        i += size;
        const firstAt = must(chunk[0])[1];
        const target = chunked.time + Math.floor(rng() * (firstAt - chunked.time + 1));
        chunkedFacts.push(...advance(chunked, target));
        chunkedFacts.push(...advance(chunked, firstAt));
        for (const [key, at] of chunk) chunkedFacts.push(...applyKey(chunked, key, at));
      }
      expect(chunked).toStrictEqual(reference);
      expect(chunkedFacts).toStrictEqual(referenceFacts);

      // Fixed ticks of various periods between keys.
      for (const period of [1, 37, 500, 1000]) {
        const ticked = createRound(schedule);
        let clock = 0;
        for (const [key, at] of keys) {
          while (clock + period <= at) {
            clock += period;
            advance(ticked, clock);
          }
          applyKey(ticked, key, at);
        }
        expect(ticked).toStrictEqual(reference);
      }
    }
  });

  it('rebuilds the state from the accepted log when stale keys were dropped by a tick', () => {
    const rng = mulberry32(5);
    for (const { schedule, keys } of timelines(11)) {
      const live = createRound(schedule);
      const accepted: Key[] = [];
      let dropped = 0;
      for (const [key, at] of keys) {
        // A tick may run ahead of the phone by up to a few seconds.
        if (rng() < 0.3) advance(live, live.time + Math.floor(rng() * 3000));
        if (at < live.time) {
          dropped += 1;
          continue;
        }
        applyKey(live, key, at);
        accepted.push([key, at]);
      }
      const end = live.time + 10_000;
      advance(live, end);
      expect(replay(schedule, accepted, end)).toStrictEqual(live);
      expect(accepted.length + dropped).toBe(keys.length);
    }
  });

  it('keys during the countdown never change the outcome', () => {
    for (const { schedule, keys } of timelines(13)) {
      const playing = keys.filter(([, at]) => at >= COUNTDOWN_MS);
      if (playing.length === 0) continue;
      const withCountdown: Key[] = [['a', 0], ['s', 100], ['ç', COUNTDOWN_MS - 1], ...playing];
      const a = replay(schedule, withCountdown);
      const b = replay(schedule, playing);
      expect(a).toStrictEqual(b);
      expect(a.misses).toBe(b.misses);
      const facts = applyKey(createRound(schedule), 'a', COUNTDOWN_MS - 1);
      expect(facts).toEqual([]);
    }
  });

  it('keys at the same millisecond are applied in array order', () => {
    const state = createRound(fixedSchedule([{ word: 'sol' }, { word: 'lua', x: 30 }]));
    advance(state, 3000);
    const ab = replay(state.schedule, [
      ['s', 3000],
      ['l', 3000],
    ]);
    const ba = replay(state.schedule, [
      ['l', 3000],
      ['s', 3000],
    ]);
    expect(ab.targetIndex).toBe(0);
    expect(ab.misses).toBe(1);
    expect(ba.targetIndex).toBe(1);
    expect(ba.misses).toBe(1);
    expect(ab).not.toStrictEqual(ba);
  });
});

describe('fact and clock invariants', () => {
  it('emits integer, chronological facts with spawns before escapes at the same instant', () => {
    for (const { schedule, keys } of timelines(17)) {
      const facts = [...replayFacts(schedule, keys), ...advance(replay(schedule, keys), 3_600_000)];
      let last = -1;
      let lastKind: SimulationFact['kind'] | null = null;
      for (const f of facts) {
        expect(Number.isInteger(f.at)).toBe(true);
        expect(f.at).toBeGreaterThanOrEqual(last);
        if (f.at === last && f.kind === 'spawned') expect(lastKind).not.toBe('escaped');
        last = f.at;
        lastKind = f.kind;
      }
      expect(facts.filter((f) => f.kind === 'finished')).toHaveLength(1);
      expect(facts.at(-1)?.kind).toBe('finished');
      const spawned = facts.filter((f) => f.kind === 'spawned').map((f) => f.index);
      expect(spawned).toEqual(schedule.words.map((w) => w.index));
    }
  });

  it('escape instants are the first whole millisecond within HIT_RADIUS', () => {
    for (const { schedule, keys } of timelines(19)) {
      const state = replay(schedule, keys, 3_600_000);
      const escapes = replayFacts(schedule, keys).filter((f) => f.kind === 'escaped');
      expect(escapes.length).toBeGreaterThan(0);
      for (const f of escapes) {
        const word = must(state.words[f.index]);
        const scheduled = must(schedule.words[f.index]);
        expect(word.status).toBe('escaped');
        expect(distanceAt(word, scheduled, f.at)).toBeLessThanOrEqual(HIT_RADIUS + 1e-9);
        expect(distanceAt(word, scheduled, f.at - 1)).toBeGreaterThan(HIT_RADIUS - 1e-9);
      }
    }
  });

  it('an escape due at the key instant wins over the key, one millisecond earlier the key wins', () => {
    for (const schedule of schedules(SEEDS)) {
      const first = must(schedule.words[0]);
      const letter = must(letters(first.word)[0]);
      const late = createRound(schedule);
      advance(late, FIRST_SPAWN_MS);
      const escapeAt = must(late.words[0]?.escapeAt);
      const facts = applyKey(late, letter, escapeAt);
      const escapedIndex = facts.findIndex((f) => f.kind === 'escaped' && f.index === 0);
      const hitIndex = facts.findIndex((f) => f.kind === 'hit');
      expect(escapedIndex).toBeGreaterThanOrEqual(0);
      if (hitIndex >= 0) expect(hitIndex).toBeGreaterThan(escapedIndex);
      expect(late.words[0]?.hits).toBe(0);

      const early = createRound(schedule);
      advance(early, FIRST_SPAWN_MS);
      const before = must(early.words[0]?.escapeAt);
      const earlyFacts = applyKey(early, letter, before - 1);
      expect(earlyFacts.some((f) => f.kind === 'hit' && f.index === 0)).toBe(true);
      expect(must(early.words[0]?.escapeAt)).toBeGreaterThan(before);
    }
  });
});

function replayFacts(schedule: Schedule, keys: readonly Key[]): SimulationFact[] {
  const state = createRound(schedule);
  return keys.flatMap(([key, at]) => applyKey(state, key, at));
}

describe('bookkeeping', () => {
  it('score, counters, best combo and accuracy agree with an independent tally of the facts', () => {
    for (const { schedule, keys } of timelines(23)) {
      const state = createRound(schedule);
      const facts: SimulationFact[] = [];
      for (const [key, at] of keys) facts.push(...applyKey(state, key, at));
      facts.push(...advance(state, 3_600_000));
      const expected = tally(schedule, facts);
      expect(summaryOf(state)).toEqual(expected);
      expect(state.bestCombo).toBe(expected.bestCombo);
      expect(facts.filter((f) => f.kind === 'miss')).toHaveLength(state.misses);
      expect(facts.filter((f) => f.kind === 'hit')).toHaveLength(state.hits);
      const finished = facts.find((f) => f.kind === 'finished');
      expect(finished && finished.summary).toEqual(expected);
    }
  });

  it('reports ms per letter from the first to the last correct letter', () => {
    for (const { schedule, keys } of timelines(29)) {
      const state = createRound(schedule);
      const facts: SimulationFact[] = [];
      for (const [key, at] of keys) facts.push(...applyKey(state, key, at));
      for (const f of facts) {
        if (f.kind !== 'destroyed') continue;
        const word = must(state.words[f.index]);
        const len = letters(must(schedule.words[f.index]).word).length;
        expect(word.lastKeyAt).toBe(f.at);
        expect(f.msPerLetter).toBe(
          Math.round((f.at - must(word.firstKeyAt)) / Math.max(1, len - 1)),
        );
      }
    }
  });
});

describe('idle pull-forward', () => {
  it('spawns at min(previous spawn + gap, screen emptied + IDLE_PULL_MS)', () => {
    for (const { schedule, keys } of timelines(31)) {
      const facts = [...replayFacts(schedule, keys), ...advance(replay(schedule, keys), 3_600_000)];
      let active = 0;
      let previousSpawn: number | null = null;
      let emptied: number | null = null;
      for (const f of facts) {
        if (f.kind === 'spawned') {
          const gap = must(schedule.words[f.index]).gapMs;
          const expected =
            previousSpawn === null
              ? FIRST_SPAWN_MS
              : emptied === null
                ? previousSpawn + gap
                : Math.min(previousSpawn + gap, emptied + IDLE_PULL_MS);
          expect(f.at, `seed ${schedule.seed} word ${f.index}`).toBe(expected);
          previousSpawn = f.at;
          emptied = null;
          active += 1;
        } else if (f.kind === 'destroyed' || f.kind === 'escaped') {
          active -= 1;
          if (active === 0 && emptied === null) emptied = f.at;
        }
      }
      expect(active).toBe(0);
    }
  });

  it('a silent round spawns at the cumulative gaps and escapes in schedule order', () => {
    for (const schedule of schedules(SEEDS)) {
      const facts = advance(createRound(schedule), 3_600_000);
      let expected = 0;
      for (const f of facts) {
        if (f.kind !== 'spawned') continue;
        expected += must(schedule.words[f.index]).gapMs;
        expect(f.at).toBe(expected);
      }
      const escapes = facts.filter((f) => f.kind === 'escaped');
      for (let i = 1; i < escapes.length; i += 1) {
        expect(must(escapes[i]).at).toBeGreaterThanOrEqual(must(escapes[i - 1]).at);
      }
    }
  });
});

describe('target lock', () => {
  it('locks the nearest word with the initial, lowest index on exact ties', () => {
    const rng = mulberry32(41);
    for (let round = 0; round < 200; round += 1) {
      const count = 2 + Math.floor(rng() * 5);
      const lanes = [20, 35, 50, 65, 80];
      const speeds = [0.5, 1, 2, 3];
      const words: FixedWord[] = Array.from({ length: count }, (_, i) => ({
        word: `s${'a'.repeat(1 + (i % 4))}`,
        x: pick(rng, lanes),
        speed: pick(rng, speeds),
        gapMs: i === 0 ? FIRST_SPAWN_MS : 0,
      }));
      const schedule = fixedSchedule(words);
      const state = createRound(schedule);
      const at = FIRST_SPAWN_MS + Math.floor(rng() * 30_000);
      advance(state, at);
      let expected: number | null = null;
      let best = Infinity;
      for (const w of state.words) {
        if (w.status !== 'active') continue;
        const d = distanceAt(w, must(schedule.words[w.index]), at);
        if (d < best) {
          best = d;
          expected = w.index;
        }
      }
      applyKey(state, 's', at);
      expect(state.targetIndex).toBe(expected);
      if (expected !== null) expect(must(state.words[expected]).hits).toBe(1);
    }
  });
});

/**
 * Perfect, miss-free run: with no lock, `choose` picks which word on screen to start; once a word
 * is locked its next letter is typed (two words may share an initial, and the lock goes to the
 * nearest one, not necessarily the chosen one). One millisecond per key, so nothing escapes.
 */
function playPerfect(
  schedule: Schedule,
  choose: (active: readonly ScheduledWord[]) => ScheduledWord,
  waitForTwo: boolean,
): RoundState {
  const state = createRound(schedule);
  advance(state, FIRST_SPAWN_MS);
  while (state.finishedAt === null) {
    const locked = state.targetIndex === null ? null : must(state.words[state.targetIndex]);
    if (locked) {
      const next = must(letters(must(schedule.words[locked.index]).word)[locked.hits]);
      applyKey(state, next, state.time + 1);
      continue;
    }
    const activeStates = state.words.filter((w) => w.status === 'active');
    const active = activeStates.map((w) => must(schedule.words[w.index]));
    // A word about to reach the ship is typed first, whatever the policy says.
    const urgent = activeStates.find((w) => must(w.escapeAt) - state.time < 1500);
    const soonest = Math.min(...activeStates.map((w) => must(w.escapeAt)));
    const canWait = state.nextSpawnAt !== null && state.nextSpawnAt < soonest - 1500;
    if (urgent) {
      applyKey(state, must(letters(must(schedule.words[urgent.index]).word)[0]), state.time + 1);
      continue;
    }
    if (active.length === 0 || (waitForTwo && active.length < 2 && canWait)) {
      advance(state, must(state.nextSpawnAt));
      continue;
    }
    applyKey(state, must(letters(choose(active).word)[0]), state.time + 1);
  }
  return state;
}

describe('maxScore bound', () => {
  const strategies: Record<string, (active: readonly ScheduledWord[]) => ScheduledWord> = {
    'schedule order': (active) => must(active[0]),
    'easiest first': (active) =>
      [...active].sort((a, b) => a.level - b.level || a.index - b.index)[0] as ScheduledWord,
    'hardest first': (active) =>
      [...active].sort((a, b) => b.level - a.level || a.index - b.index)[0] as ScheduledWord,
    'latest first': (active) => must(active[active.length - 1]),
  };

  it('bounds the schedule-order perfect run tightly', () => {
    for (const schedule of schedules(SEEDS)) {
      const state = playPerfect(schedule, must(strategies['schedule order']), false);
      expect(summaryOf(state)).toMatchObject({ misses: 0, missed: 0, words: 20 });
      expect(state.score).toBeLessThanOrEqual(maxScore(schedule));
      // A sanity bound is only useful when it stays close to a real perfect run.
      expect(maxScore(schedule) - state.score).toBeLessThanOrEqual(1000);
    }
  });

  it('is not exceeded by any miss-free typing order of the words on screen', () => {
    const over: string[] = [];
    for (const schedule of schedules(SEEDS)) {
      for (const [name, choose] of Object.entries(strategies)) {
        const state = playPerfect(schedule, choose, true);
        const summary = summaryOf(state);
        expect(summary.misses).toBe(0);
        expect(summary.missed).toBe(0);
        if (state.score > maxScore(schedule)) {
          over.push(`seed ${schedule.seed} ${name}: ${state.score} > ${maxScore(schedule)}`);
        }
      }
    }
    expect(over).toEqual([]);
  });

  it('covers a harder word scheduled before an easier one across a multiplier step', () => {
    // 10 hits on the first word, then the level-3 word at combo 10-11 (x1) or 12-13 (x2).
    const schedule = fixedSchedule([
      { word: 'aaaaaaaaaa', level: 1 },
      { word: 'bb', level: 3 },
      { word: 'cc', level: 1 },
    ]);
    const inOrder = playPerfect(schedule, (active) => must(active[0]), false);
    expect(summaryOf(inOrder)).toMatchObject({ misses: 0, missed: 0, words: 3 });
    expect(inOrder.score).toBeLessThanOrEqual(maxScore(schedule));
    const easiestFirst = playPerfect(
      schedule,
      (active) => [...active].sort((a, b) => a.level - b.level)[0] as ScheduledWord,
      true,
    );
    expect(summaryOf(easiestFirst)).toMatchObject({ misses: 0, missed: 0, words: 3 });
    expect(easiestFirst.score).toBeLessThanOrEqual(maxScore(schedule));
  });
});
