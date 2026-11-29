import { describe, expect, it } from 'vitest';

import { PT_BR_REPERTOIRE } from '../content/pt-br-words.js';
import { mulberry32 } from './random.js';
import {
  BASE_SPEED,
  FIRST_SPAWN_MS,
  SHIP,
  SPAWN_Y,
  WORLD_W,
  buildSchedule,
  comboMultiplier,
  maxScore,
  spreadInitials,
} from './schedule.js';
import { pickMixed } from './words.js';

const config = { wordsPerGame: 20 };

describe('buildSchedule', () => {
  it('is deterministic for the same seed and differs between seeds', () => {
    const a = buildSchedule(42, config, PT_BR_REPERTOIRE);
    const b = buildSchedule(42, config, PT_BR_REPERTOIRE);
    expect(a).toEqual(b);
    const c = buildSchedule(43, config, PT_BR_REPERTOIRE);
    expect(c.words.map((w) => w.word)).not.toEqual(a.words.map((w) => w.word));
  });

  it('keeps the words of pickMixed, reordered, with no duplicates', () => {
    const schedule = buildSchedule(7, config, PT_BR_REPERTOIRE);
    const picked = pickMixed(config.wordsPerGame, mulberry32(7), PT_BR_REPERTOIRE);
    const words = schedule.words.map((w) => w.word);
    expect(words.length).toBe(config.wordsPerGame);
    expect(new Set(words).size).toBe(words.length);
    expect([...words].sort()).toEqual([...picked].sort());
    expect(schedule.seed).toBe(7);
    expect(schedule.wordsPerGame).toBe(config.wordsPerGame);
  });

  it('spreads the initials greedily within a 4-word window', () => {
    expect(spreadInitials(['aa', 'ab', 'ba', 'ac', 'ca'])).toEqual(['aa', 'ba', 'ca', 'ab', 'ac']);
    expect(spreadInitials(['aa', 'ab', 'ac', 'ad', 'ae'])).toEqual(['aa', 'ab', 'ac', 'ad', 'ae']);
    expect(spreadInitials([])).toEqual([]);
  });

  it('orders the picked words with spreadInitials and consumes no PRNG for it', () => {
    for (const seed of [1, 2, 3, 99, 1234]) {
      const words = buildSchedule(seed, config, PT_BR_REPERTOIRE).words.map((w) => w.word);
      const picked = pickMixed(config.wordsPerGame, mulberry32(seed), PT_BR_REPERTOIRE);
      expect(words).toEqual(spreadInitials(picked));
      // Adjacent repeats are rare after spreading; the raw draw has no such guarantee.
      const repeats = words.filter((w, i) => i > 0 && w[0] === words[i - 1]?.[0]).length;
      expect(repeats).toBeLessThanOrEqual(2);
    }
  });

  it('derives index, level, lane, speed, gap and distance per word', () => {
    const schedule = buildSchedule(11, config, PT_BR_REPERTOIRE);
    schedule.words.forEach((w, index) => {
      const len = Array.from(w.word).length;
      const half = Math.min(30, len * 1.6 + 6);
      expect(w.index).toBe(index);
      expect(w.level).toBe(PT_BR_REPERTOIRE.info.get(w.word)?.level);
      expect(w.x).toBeGreaterThanOrEqual(half);
      expect(w.x).toBeLessThanOrEqual(WORLD_W - half);
      expect(w.speed).toBeGreaterThanOrEqual(BASE_SPEED * 0.85 * 0.7);
      expect(w.speed).toBeLessThanOrEqual(BASE_SPEED * 1.6 * 1.15 * 1.1);
      expect(Number.isInteger(w.gapMs)).toBe(true);
      expect(w.gapMs).toBe(index === 0 ? FIRST_SPAWN_MS : w.gapMs);
      if (index > 0) {
        // The gap before a word uses the progress of the previous one (index / count).
        const lastGapProgress = (config.wordsPerGame - 1) / config.wordsPerGame;
        expect(w.gapMs).toBeGreaterThanOrEqual(
          Math.round(2400 * (1 - 0.4 * lastGapProgress) * 0.75),
        );
        expect(w.gapMs).toBeLessThanOrEqual(Math.round(2400 * (1 - 0.4 / 20) * 1.25));
      }
      const dx = w.x - SHIP.x;
      const dy = SPAWN_Y - SHIP.y;
      expect(w.distance).toBe(Math.sqrt(dx * dx + dy * dy));
    });
    expect(schedule.words[0]?.gapMs).toBe(FIRST_SPAWN_MS);
  });
});

describe('comboMultiplier', () => {
  it('rises by one every 12 hits up to x5', () => {
    expect(comboMultiplier(0)).toBe(1);
    expect(comboMultiplier(11)).toBe(1);
    expect(comboMultiplier(12)).toBe(2);
    expect(comboMultiplier(48)).toBe(5);
    expect(comboMultiplier(1000)).toBe(5);
  });
});

describe('maxScore', () => {
  it('matches the letter weights sorted ascending with the non-decreasing combo multiplier', () => {
    const schedule = buildSchedule(5, { wordsPerGame: 5 }, PT_BR_REPERTOIRE);
    // ⌈5/3⌉ = 2 words of level 1, 2 of level 2, 1 of level 3 (before reordering).
    const weights: number[] = [];
    let level2 = 0;
    for (const w of schedule.words) {
      const len = Array.from(w.word).length;
      const levelMult = { 1: 1, 2: 1.5, 3: 2 }[w.level];
      for (let i = 0; i < len - 1; i += 1) weights.push(10 * levelMult);
      weights.push(10 * levelMult + len * 5 * levelMult);
      if (w.level === 2) level2 += 1;
    }
    weights.sort((a, b) => a - b);
    let expected = 0;
    weights.forEach((weight, i) => {
      expected += weight * (1 + Math.min(4, Math.floor(i / 12)));
    });
    expect(maxScore(schedule)).toBe(Math.ceil(expected + 0.5 * level2));
    expect(Number.isInteger(maxScore(schedule))).toBe(true);
  });

  it('is not reached below by a schedule-order perfect run', () => {
    const schedule = buildSchedule(5, { wordsPerGame: 5 }, PT_BR_REPERTOIRE);
    let combo = 0;
    let perfect = 0;
    for (const w of schedule.words) {
      const len = Array.from(w.word).length;
      const levelMult = { 1: 1, 2: 1.5, 3: 2 }[w.level];
      let mult = 1;
      for (let i = 0; i < len; i += 1) {
        mult = (1 + Math.min(4, Math.floor(combo / 12))) * levelMult;
        perfect += Math.round(10 * mult);
        combo += 1;
      }
      perfect += Math.round(len * 5 * mult);
    }
    expect(maxScore(schedule)).toBeGreaterThanOrEqual(perfect);
  });

  it('is positive and grows with the number of words', () => {
    const small = maxScore(buildSchedule(1, { wordsPerGame: 5 }, PT_BR_REPERTOIRE));
    const large = maxScore(buildSchedule(1, { wordsPerGame: 40 }, PT_BR_REPERTOIRE));
    expect(small).toBeGreaterThan(0);
    expect(large).toBeGreaterThan(small);
  });
});
