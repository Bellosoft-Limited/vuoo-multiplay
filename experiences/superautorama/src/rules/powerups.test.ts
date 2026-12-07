import { describe, expect, it } from 'vitest';

import { POWER_UPS, type PowerUp } from '../contracts.js';
import {
  activate,
  BANANA_SAFE_SPEED,
  bananaOutcome,
  BOOST_TICKS,
  clearPowerUps,
  createCarPowerUps,
  createRng,
  crossedBanana,
  drawPlace,
  drawPowerUp,
  nextRandom,
  SHIELD_TICKS,
  tickEffects,
  type DrawPlace,
} from './powerups.js';

function tally(place: DrawPlace, draws = 4000, seed = 7): Record<PowerUp, number> {
  const rng = createRng(seed);
  const counts: Record<PowerUp, number> = { shield: 0, banana: 0, boost: 0 };
  for (let i = 0; i < draws; i += 1) counts[drawPowerUp(rng, place)] += 1;
  return counts;
}

describe('draw', () => {
  it('is deterministic for a seed and stays in [0, 1)', () => {
    const a = createRng(42);
    const b = createRng(42);
    const values = Array.from({ length: 50 }, () => nextRandom(a));
    expect(values).toEqual(Array.from({ length: 50 }, () => nextRandom(b)));
    expect(values.every((value) => value >= 0 && value < 1)).toBe(true);
    expect(new Set(values).size).toBe(50);
  });

  it('places by the cars strictly ahead and behind, so tied cars share a place', () => {
    expect(drawPlace(0, 0)).toBe('leader');
    expect(drawPlace(0, 2)).toBe('leader');
    expect(drawPlace(1, 1)).toBe('middle');
    expect(drawPlace(2, 0)).toBe('last');
    expect(drawPlace(1, 0)).toBe('last');
  });

  it('never gives the leader a banana', () => {
    const counts = tally('leader');
    expect(counts.banana).toBe(0);
    expect(counts.shield).toBeGreaterThan(counts.boost);
  });

  it('gives cars further back more boosts, following the weights', () => {
    const last = tally('last');
    const middle = tally('middle');
    for (const kind of POWER_UPS) expect(last[kind]).toBeGreaterThan(0);
    // Weights 1:2:3 for the last car and 1:2:2 in the middle.
    expect(last.boost / 4000).toBeCloseTo(3 / 6, 1);
    expect(last.shield / 4000).toBeCloseTo(1 / 6, 1);
    expect(middle.banana / 4000).toBeCloseTo(2 / 5, 1);
    expect(last.boost).toBeGreaterThan(middle.boost);
  });
});

describe('shield and boost', () => {
  it('run for their own time, restart when used again and clear together', () => {
    const state = createCarPowerUps();
    activate(state, 'shield');
    activate(state, 'boost');
    expect(state).toEqual({ held: null, shieldTicks: SHIELD_TICKS, boostTicks: BOOST_TICKS });
    for (let i = 0; i < BOOST_TICKS; i += 1) tickEffects(state);
    expect(state.boostTicks).toBe(0);
    expect(state.shieldTicks).toBe(SHIELD_TICKS - BOOST_TICKS);
    activate(state, 'shield');
    expect(state.shieldTicks).toBe(SHIELD_TICKS);
    tickEffects(state);
    expect(state.boostTicks).toBe(0);
    state.held = 'banana';
    clearPowerUps(state);
    expect(state).toEqual(createCarPowerUps());
  });
});

describe('bananas', () => {
  const bananas = [
    { lane: 1, s: 500 },
    { lane: 0, s: 300 },
    { lane: 1, s: 400 },
  ];

  it('finds the nearest banana of the lane passed in a step', () => {
    expect(crossedBanana(bananas, 1, 390, 520)).toBe(2);
    expect(crossedBanana(bananas, 1, 400, 499)).toBe(-1);
    expect(crossedBanana(bananas, 1, 499, 500)).toBe(0);
    expect(crossedBanana(bananas, 0, 0, 1000)).toBe(1);
    expect(crossedBanana(bananas, 2, 0, 1000)).toBe(-1);
  });

  it('deslots a car that is too fast, unless a shield takes it', () => {
    expect(bananaOutcome(BANANA_SAFE_SPEED + 1, false)).toBe('hit');
    expect(bananaOutcome(BANANA_SAFE_SPEED, false)).toBe('eased');
    expect(bananaOutcome(BANANA_SAFE_SPEED + 1, true)).toBe('blocked');
  });
});
