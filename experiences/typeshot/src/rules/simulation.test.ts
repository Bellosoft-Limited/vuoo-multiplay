import { describe, expect, it } from 'vitest';

import { PT_BR_REPERTOIRE } from '../content/pt-br-words.js';
import {
  COUNTDOWN_MS,
  FIRST_SPAWN_MS,
  HIT_RADIUS,
  IDLE_PULL_MS,
  KNOCKBACK,
  LEVEL_MULT,
  buildSchedule,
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
  isLetter,
  letterOf,
  phaseAt,
  replay,
  summaryOf,
  type RoundState,
  type SimulationFact,
} from './simulation.js';

interface FixedWord {
  word: string;
  level?: Level;
  x?: number;
  speed?: number;
  gapMs?: number;
}

/** A schedule built by hand: slow words in the centre lane, spawned one after another. */
function fixedSchedule(words: FixedWord[]): Schedule {
  return {
    seed: 0,
    wordsPerGame: words.length,
    words: words.map((w, index): ScheduledWord => {
      const x = w.x ?? 50;
      return {
        index,
        word: w.word,
        level: w.level ?? PT_BR_REPERTOIRE.info.get(w.word)?.level ?? 1,
        x,
        speed: w.speed ?? 1,
        gapMs: w.gapMs ?? (index === 0 ? FIRST_SPAWN_MS : 0),
        distance: spawnDistance(x),
      };
    }),
  };
}

/** Round with the fixed words already on screen (clock at `at`). */
function activeRound(words: FixedWord[], at = 3000): RoundState {
  const state = createRound(fixedSchedule(words));
  advance(state, at);
  return state;
}

function typeAll(state: RoundState, text: string, from: number, step = 10): SimulationFact[] {
  const facts: SimulationFact[] = [];
  Array.from(text).forEach((ch, i) => facts.push(...applyKey(state, ch, from + i * step)));
  return facts;
}

const kinds = (facts: SimulationFact[]): string[] => facts.map((f) => f.kind);

/** Narrows a value the test knows to be present; fails loudly otherwise. */
function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('Expected a value');
  return value;
}

describe('letters', () => {
  it('normalises to lower-case NFC and accepts only letters', () => {
    expect(letterOf('A')).toBe('a');
    expect(letterOf('é')).toBe('é');
    expect(isLetter('ç')).toBe(true);
    expect(isLetter('1')).toBe(false);
    expect(isLetter('ab')).toBe(false);
    expect(isLetter('')).toBe(false);
  });
});

describe('phases and clock', () => {
  it('counts down, then plays, then is over', () => {
    const state = createRound(fixedSchedule([{ word: 'sol', speed: 100 }]));
    expect(phaseAt(state, 0)).toBe('countdown');
    expect(phaseAt(state, COUNTDOWN_MS - 1)).toBe('countdown');
    expect(phaseAt(state, COUNTDOWN_MS)).toBe('playing');
    advance(state, 60_000);
    expect(state.finishedAt).not.toBeNull();
    expect(phaseAt(state, 60_000)).toBe('over');
    expect(phaseAt(state, must(state.finishedAt) - 1)).toBe('playing');
  });

  it('ignores keys during the countdown and keys earlier than the clock', () => {
    const state = activeRound([{ word: 'sol' }]);
    const before = structuredClone(state);
    expect(applyKey(state, 's', 1000)).toEqual([]);
    expect(state).toEqual(before);
    const countdown = createRound(fixedSchedule([{ word: 'sol' }]));
    expect(applyKey(countdown, 's', 1000)).toEqual([]);
    expect(countdown.misses).toBe(0);
    expect(countdown.hits).toBe(0);
    expect(countdown.time).toBe(1000);
  });

  it('spawns the first word at FIRST_SPAWN_MS and advancing backwards is a no-op', () => {
    const state = createRound(fixedSchedule([{ word: 'sol' }]));
    expect(advance(state, FIRST_SPAWN_MS - 1)).toEqual([]);
    expect(state.words[0]?.status).toBe('queued');
    expect(advance(state, FIRST_SPAWN_MS)).toEqual([
      { kind: 'spawned', index: 0, at: FIRST_SPAWN_MS },
    ]);
    expect(state.words[0]?.status).toBe('active');
    expect(state.words[0]?.spawnAt).toBe(FIRST_SPAWN_MS);
    expect(advance(state, 100)).toEqual([]);
    expect(state.time).toBe(FIRST_SPAWN_MS);
  });

  it('ignores non-letter keys without counting a miss', () => {
    const state = activeRound([{ word: 'sol' }]);
    expect(applyKey(state, '1', 3100)).toEqual([]);
    expect(applyKey(state, ' ', 3200)).toEqual([]);
    expect(state.misses).toBe(0);
    expect(state.lastKeyAt).toBeNull();
  });
});

describe('typing (legacy parity)', () => {
  it('locks the nearest word starting with the letter', () => {
    // Both spawn at 2400 in the same lane; 'sol' is much faster, so it is nearer at 3400.
    const state = activeRound(
      [
        { word: 'sapo', speed: 1 },
        { word: 'sol', speed: 50 },
      ],
      3400,
    );
    const facts = applyKey(state, 's', 3400);
    expect(state.targetIndex).toBe(1);
    expect(state.words[1]?.hits).toBe(1);
    expect(state.words[0]?.hits).toBe(0);
    expect(facts).toEqual([{ kind: 'hit', index: 1, at: 3400, points: 10 }]);
  });

  it('breaks a distance tie by the lowest schedule index', () => {
    const state = activeRound([{ word: 'sapo' }, { word: 'sol' }]);
    applyKey(state, 's', 3000);
    expect(state.targetIndex).toBe(0);
  });

  it('keeps the lock on a wrong letter and resets the combo', () => {
    const state = activeRound([{ word: 'sol' }, { word: 'lua', x: 30 }]);
    typeAll(state, 'so', 3000);
    expect(state.combo).toBe(2);
    const facts = applyKey(state, 'u', 3100);
    expect(facts).toEqual([{ kind: 'miss', at: 3100 }]);
    expect(state.combo).toBe(0);
    expect(state.bestCombo).toBe(2);
    expect(state.misses).toBe(1);
    expect(state.targetIndex).toBe(0);
    expect(state.lastKeyAt).toBe(3100);
  });

  it('counts accents: without it a miss, with it the word completes', () => {
    const state = activeRound([{ word: 'mão' }]);
    typeAll(state, 'ma', 3000);
    expect(state.misses).toBe(1);
    const facts = typeAll(state, 'ão', 3100);
    expect(kinds(facts)).toEqual(['hit', 'hit', 'destroyed', 'finished']);
    expect(summaryOf(state).words).toBe(1);
  });

  it('accepts NFD input from a physical keyboard', () => {
    const state = activeRound([{ word: 'pé' }]);
    applyKey(state, 'p', 3000);
    const facts = applyKey(state, 'é', 3100);
    expect(kinds(facts)).toContain('destroyed');
    expect(summaryOf(state).words).toBe(1);
  });

  it('scores the completed word and measures ms per letter', () => {
    const state = activeRound([{ word: 'sol' }]);
    applyKey(state, 's', 3000);
    applyKey(state, 'o', 3150);
    const facts = applyKey(state, 'l', 3400);
    // 10 per letter plus 5 per letter at the end.
    expect(state.score).toBe(45);
    expect(facts[0]).toEqual({ kind: 'hit', index: 0, at: 3400, points: 10 });
    expect(facts[1]).toEqual({
      kind: 'destroyed',
      index: 0,
      at: 3400,
      points: 15,
      msPerLetter: 200,
    });
    expect(state.words[0]).toMatchObject({
      status: 'destroyed',
      hits: 3,
      firstKeyAt: 3000,
      lastKeyAt: 3400,
      escapeAt: null,
    });
    expect(state.targetIndex).toBeNull();
  });

  it('doubles the points of a level 3 word', () => {
    expect(PT_BR_REPERTOIRE.info.get('cachorro')?.level).toBe(3);
    const state = activeRound([{ word: 'cachorro' }]);
    typeAll(state, 'cachorro', 3000);
    expect(state.score).toBe(8 * 15 * LEVEL_MULT[3]);
    expect(state.score).toBe(240);
  });

  it('raises the multiplier every 12 consecutive hits, read before the hit counts', () => {
    const state = activeRound([{ word: 'abacaxi' }, { word: 'banana', gapMs: 0 }]);
    const factsA = typeAll(state, 'abacaxi', 3000); // 7 letters, combo 0 → 7
    const factsB = typeAll(state, 'banana', 3100); // letters 8 → 13; the 13th hit has combo 12
    const points = [...factsA, ...factsB]
      .filter((f) => f.kind === 'hit')
      .map((f) => (f as { points: number }).points);
    const level = (w: string) => LEVEL_MULT[must(PT_BR_REPERTOIRE.info.get(w)).level];
    expect(points.slice(0, 7)).toEqual(Array(7).fill(Math.round(10 * level('abacaxi'))));
    expect(points.slice(7, 12)).toEqual(Array(5).fill(Math.round(10 * level('banana'))));
    expect(points[12]).toBe(Math.round(20 * level('banana')));
    expect(state.bestCombo).toBe(13);
  });
});

describe('movement and escapes', () => {
  it('reports the analytic distance and escape instant', () => {
    const state = activeRound([{ word: 'sol', speed: 10 }], 2400);
    const scheduled = must(state.schedule.words[0]);
    const word = must(state.words[0]);
    expect(scheduled.distance).toBe(147);
    expect(distanceAt(word, scheduled, 2400)).toBe(147);
    expect(distanceAt(word, scheduled, 3400)).toBe(137);
    const expected = 2400 + (1000 * (147 - HIT_RADIUS)) / 10;
    expect(word.escapeAt).toBe(expected);
    expect(advance(state, expected - 1)).toEqual([]);
    expect(word.status).toBe('active');
  });

  it('an escape sets missed and resets the combo without finishing the round', () => {
    const state = activeRound(
      [
        { word: 'sol', speed: 10 },
        { word: 'lua', speed: 1 },
      ],
      2400,
    );
    typeAll(state, 'lu', 2500);
    expect(state.combo).toBe(2);
    const escapeAt = must(state.words[0]?.escapeAt);
    const facts = advance(state, escapeAt);
    expect(facts).toEqual([{ kind: 'escaped', index: 0, at: escapeAt }]);
    expect(summaryOf(state).missed).toBe(1);
    expect(state.combo).toBe(0);
    expect(state.finishedAt).toBeNull();
    expect(phaseAt(state, escapeAt)).toBe('playing');
    expect(state.targetIndex).toBe(1);
  });

  it('clears the lock when the locked word escapes', () => {
    const state = activeRound([{ word: 'sol', speed: 10 }], 2400);
    applyKey(state, 's', 2500);
    advance(state, must(state.words[0]?.escapeAt));
    expect(state.targetIndex).toBeNull();
  });

  it('delays the escape by KNOCKBACK / speed per hit', () => {
    const state = activeRound([{ word: 'sol', speed: 10 }], 2400);
    const word = must(state.words[0]);
    const base = must(word.escapeAt);
    applyKey(state, 's', 2500);
    expect(word.escapeAt).toBe(Math.ceil(base + (1000 * KNOCKBACK) / 10));
    applyKey(state, 'o', 2600);
    expect(word.escapeAt).toBe(Math.ceil(base + (2 * 1000 * KNOCKBACK) / 10));
    expect(distanceAt(word, must(state.schedule.words[0]), 2600)).toBeCloseTo(
      147 - 2 + 2 * KNOCKBACK,
      10,
    );
  });

  it('processes an escape due at the key instant before the key', () => {
    const state = activeRound(
      [
        { word: 'sol', speed: 10 },
        { word: 'lua', speed: 1 },
      ],
      2400,
    );
    const escapeAt = must(state.words[0]?.escapeAt);
    const facts = applyKey(state, 's', escapeAt);
    expect(kinds(facts)).toEqual(['escaped', 'miss']);
    expect(state.targetIndex).toBeNull();
  });

  it('spawns before an escape due at the same instant', () => {
    // 'sol' escapes at 2400 + 14200 = 16600; 'lua' is scheduled exactly then.
    const state = activeRound(
      [
        { word: 'sol', speed: 10 },
        { word: 'lua', gapMs: 14200 },
      ],
      2400,
    );
    const facts = advance(state, 16600);
    expect(facts).toEqual([
      { kind: 'spawned', index: 1, at: 16600 },
      { kind: 'escaped', index: 0, at: 16600 },
    ]);
    expect(state.emptiedAt).toBeNull();
    expect(state.finishedAt).toBeNull();
  });

  it('a fully silent round finishes with every word missed', () => {
    const schedule = buildSchedule(3, { wordsPerGame: 20 }, PT_BR_REPERTOIRE);
    const state = createRound(schedule);
    const facts = advance(state, 60 * 60_000);
    const finished = facts.filter((f) => f.kind === 'finished');
    expect(finished).toHaveLength(1);
    expect(facts.filter((f) => f.kind === 'escaped')).toHaveLength(20);
    expect(state.finishedAt).not.toBeNull();
    expect(phaseAt(state, state.time)).toBe('over');
    const summary = summaryOf(state);
    expect(summary).toEqual({
      score: 0,
      words: 0,
      missed: 20,
      hits: 0,
      misses: 0,
      accuracy: 100,
      bestCombo: 0,
    });
    expect(finished[0]).toEqual({ kind: 'finished', at: state.finishedAt, summary });
    expect(state.words.every((w) => w.status === 'escaped')).toBe(true);
  });
});

describe('spawn timing', () => {
  it('pulls the next spawn forward when the screen empties', () => {
    const state = activeRound([{ word: 'sol' }, { word: 'lua', gapMs: 5000 }], 2400);
    expect(state.nextSpawnAt).toBe(2400 + 5000);
    typeAll(state, 'sol', 3000, 100); // destroyed at 3200
    expect(state.emptiedAt).toBe(3200);
    expect(state.nextSpawnAt).toBe(3200 + IDLE_PULL_MS);
    expect(advance(state, 3599)).toEqual([]);
    expect(advance(state, 3600)).toEqual([{ kind: 'spawned', index: 1, at: 3600 }]);
    expect(state.emptiedAt).toBeNull();
    expect(state.nextSpawnAt).toBeNull();
  });

  it('keeps the scheduled gap when it is earlier than the idle pull', () => {
    const state = activeRound([{ word: 'sol' }, { word: 'lua', gapMs: 1000 }], 2400);
    typeAll(state, 'sol', 3000, 100);
    expect(state.nextSpawnAt).toBe(3400);
    expect(advance(state, 3400)).toEqual([{ kind: 'spawned', index: 1, at: 3400 }]);
  });

  it('chains spawns from the previous spawn instant', () => {
    const state = createRound(
      fixedSchedule([{ word: 'sol' }, { word: 'lua', gapMs: 1000 }, { word: 'mar', gapMs: 700 }]),
    );
    expect(kinds(advance(state, 2400))).toEqual(['spawned']);
    expect(state.nextSpawnAt).toBe(3400);
    expect(advance(state, 4100)).toEqual([
      { kind: 'spawned', index: 1, at: 3400 },
      { kind: 'spawned', index: 2, at: 4100 },
    ]);
  });
});

/**
 * Scripted player over a real schedule: every 90 ms types the next letter of the locked or lowest
 * active word, with a wrong key every seventh stroke and pauses that let some words escape.
 */
function scriptedKeys(schedule: Schedule): (readonly [string, number])[] {
  const state = createRound(schedule);
  const keys: (readonly [string, number])[] = [];
  let at = COUNTDOWN_MS;
  let stroke = 0;
  while (state.finishedAt === null && at < 600_000) {
    advance(state, at);
    const target =
      state.targetIndex !== null
        ? state.words[state.targetIndex]
        : state.words.find((w) => w.status === 'active');
    if (target && target.status === 'active') {
      stroke += 1;
      const word = Array.from(must(schedule.words[target.index]).word);
      const key = stroke % 7 === 0 ? 'z' : must(word[target.hits]);
      keys.push([key, at]);
      applyKey(state, key, at);
      at += stroke % 11 === 0 ? 4000 : 90;
    } else {
      at += 50;
    }
  }
  return keys;
}

describe('replay', () => {
  const schedule = buildSchedule(2024, { wordsPerGame: 20 }, PT_BR_REPERTOIRE);
  const keys = scriptedKeys(schedule);

  it('plays a mixed round with hits, misses and escapes', () => {
    const state = replay(schedule, keys, 600_000);
    const summary = summaryOf(state);
    expect(state.finishedAt).not.toBeNull();
    expect(summary.words).toBeGreaterThan(0);
    expect(summary.missed).toBeGreaterThan(0);
    expect(summary.misses).toBeGreaterThan(0);
    expect(summary.words + summary.missed).toBe(20);
  });

  it('reaches the same state one key at a time, batched, or with intermediate advances', () => {
    const batched = replay(schedule, keys);
    const batchedFacts: SimulationFact[] = [];
    const oneByOne = createRound(schedule);
    for (const [key, at] of keys) batchedFacts.push(...applyKey(oneByOne, key, at));
    expect(oneByOne).toEqual(batched);

    const withAdvances = createRound(schedule);
    const advancedFacts: SimulationFact[] = [];
    let previous = 0;
    for (const [key, at] of keys) {
      advancedFacts.push(...advance(withAdvances, Math.floor((previous + at) / 2)));
      advancedFacts.push(...advance(withAdvances, at));
      advancedFacts.push(...applyKey(withAdvances, key, at));
      previous = at;
    }
    expect(withAdvances).toEqual(batched);
    expect(advancedFacts).toEqual(batchedFacts);

    const tickEvery = createRound(schedule);
    let clock = 0;
    for (const [key, at] of keys) {
      while (clock + 500 < at) {
        clock += 500;
        advance(tickEvery, clock);
      }
      applyKey(tickEvery, key, at);
    }
    expect(tickEvery).toEqual(batched);
  });

  it('advances to the requested instant after the keys', () => {
    const last = must(keys.at(-1))[1];
    const state = replay(schedule, keys.slice(0, 5), last);
    expect(state.time).toBe(last);
  });
});

describe('maxScore bound', () => {
  const schedule = buildSchedule(77, { wordsPerGame: 20 }, PT_BR_REPERTOIRE);

  it('is not exceeded by a perfect player typing each word as it spawns', () => {
    const state = createRound(schedule);
    advance(state, FIRST_SPAWN_MS);
    while (state.finishedAt === null) {
      const active = state.words.find((w) => w.status === 'active');
      if (!active) {
        advance(state, must(state.nextSpawnAt));
        continue;
      }
      const word = Array.from(must(schedule.words[active.index]).word);
      for (const ch of word.slice(active.hits)) applyKey(state, ch, state.time + 1);
    }
    const summary = summaryOf(state);
    expect(summary.missed).toBe(0);
    expect(summary.misses).toBe(0);
    expect(summary.words).toBe(20);
    expect(summary.accuracy).toBe(100);
    expect(state.score).toBeLessThanOrEqual(maxScore(schedule));
  });

  it('is not exceeded by the scripted player', () => {
    const state = replay(schedule, scriptedKeys(schedule), 600_000);
    expect(state.score).toBeLessThanOrEqual(maxScore(schedule));
  });
});
