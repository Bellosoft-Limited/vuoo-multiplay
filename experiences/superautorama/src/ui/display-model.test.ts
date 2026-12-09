import { describe, expect, it } from 'vitest';

import { WIRE_SCALE, type CarWire, type SuperautoramaPublicState } from '../contracts.js';
import { createDisplayModel, isPublicState, RENDER_DELAY_MS } from './display-model.js';

const MS_PER_TICK = 1000 / 60;

function wireCar(overrides: Partial<CarWire> = {}): CarWire {
  return {
    lane: 0,
    participantId: 'p-ana',
    s: 0,
    v: 0,
    lap: 0,
    position: 1,
    status: 'run',
    warn: false,
    penaltyTicks: 0,
    throttle: 32,
    powerUp: null,
    shieldTicks: 0,
    boostTicks: 0,
    outTick: null,
    ...overrides,
  };
}

function state(tick: number, cars: CarWire[], raceId = 1): SuperautoramaPublicState {
  return {
    phase: 'racing',
    raceId,
    tick,
    goTick: 0,
    graceEndTick: null,
    resultsEndTick: null,
    laps: 3,
    seats: [],
    waiting: [],
    cars,
    bananas: [],
    results: null,
    bestLaps: [],
    cup: null,
  };
}

/** Pushes a state for `tick` at the local time it would arrive with no network delay. */
const at = (tick: number) => tick * MS_PER_TICK;

describe('display model', () => {
  it('has nothing to draw before the first state', () => {
    expect(createDisplayModel({ deslotPenaltyMs: 2000 }).sample(0)).toBeNull();
  });

  it('draws RENDER_DELAY_MS behind the newest state, interpolating the distance', () => {
    const model = createDisplayModel({ deslotPenaltyMs: 2000 });
    model.push(state(0, [wireCar({ s: 0, v: 600 })]), at(0));
    model.push(state(3, [wireCar({ s: 30 * WIRE_SCALE, v: 600 })]), at(3));
    model.push(state(6, [wireCar({ s: 60 * WIRE_SCALE, v: 600 })]), at(6));
    const frame = model.sample(at(6) + RENDER_DELAY_MS - 2 * MS_PER_TICK);
    expect(frame?.tick).toBeCloseTo(4);
    expect(frame?.cars[0]?.s).toBeCloseTo(40);
    expect(frame?.latest.tick).toBe(6);
  });

  it('follows the simulation clock, not the arrival times', () => {
    const model = createDisplayModel({ deslotPenaltyMs: 2000 });
    // The second state arrives late; the first one sets the clock.
    model.push(state(0, [wireCar({ s: 0 })]), at(0));
    model.push(state(6, [wireCar({ s: 60 * WIRE_SCALE })]), at(6) + 40);
    const frame = model.sample(at(3) + RENDER_DELAY_MS);
    // Within the small drift the clock estimate allows towards later arrivals.
    expect(frame?.cars[0]?.s).toBeCloseTo(30, 0);
  });

  it('moves a running car on by its speed for a short while past the newest state', () => {
    const model = createDisplayModel({ deslotPenaltyMs: 2000 });
    model.push(state(0, [wireCar({ s: 0, v: 600 })]), at(0));
    const frame = model.sample(at(3) + RENDER_DELAY_MS);
    expect(frame?.cars[0]?.s).toBeCloseTo(30);
    const capped = model.sample(at(60) + RENDER_DELAY_MS);
    expect(capped?.cars[0]?.s).toBeCloseTo(60);
  });

  it('knows when a car flew off from the penalty left, and how fast it was going', () => {
    const model = createDisplayModel({ deslotPenaltyMs: 1000 });
    model.push(state(0, [wireCar({ s: 100 * WIRE_SCALE, v: 480 })]), at(0));
    // Flew off at tick 2 (60 ticks of penalty, 58 left at tick 4).
    model.push(
      state(4, [wireCar({ s: 116 * WIRE_SCALE, v: 0, status: 'off', penaltyTicks: 58 })]),
      at(4),
    );
    const before = model.sample(at(1) + RENDER_DELAY_MS)?.cars[0];
    expect(before?.status).toBe('run');
    const after = model.sample(at(3) + RENDER_DELAY_MS)?.cars[0];
    expect(after?.status).toBe('off');
    expect(after?.offElapsedMs).toBeCloseTo(MS_PER_TICK);
    expect(after?.offSpeed).toBe(480);
    expect(after?.s).toBeCloseTo(116);
    expect(after?.penaltyLeftMs).toBeCloseTo(59 * MS_PER_TICK);
  });

  it('keeps a car off the track until its penalty ends, then puts it back', () => {
    const model = createDisplayModel({ deslotPenaltyMs: 1000 });
    model.push(state(60, [wireCar({ s: 400, status: 'off', penaltyTicks: 2, v: 0 })]), at(60));
    model.push(state(63, [wireCar({ s: 400, status: 'run', v: 10 })]), at(63));
    expect(model.sample(at(61) + RENDER_DELAY_MS)?.cars[0]?.status).toBe('off');
    expect(model.sample(at(62.5) + RENDER_DELAY_MS)?.cars[0]?.status).toBe('run');
  });

  it('does not blend two races together', () => {
    const model = createDisplayModel({ deslotPenaltyMs: 2000 });
    model.push(state(0, [wireCar({ s: 4000 * WIRE_SCALE })], 1), at(0));
    model.push(state(6, [wireCar({ s: 0 })], 2), at(6));
    expect(model.sample(at(3) + RENDER_DELAY_MS)?.cars[0]?.s).toBe(0);
  });

  it('starts over when the ticks go back (the room restarted)', () => {
    const model = createDisplayModel({ deslotPenaltyMs: 2000 });
    model.push(state(5000, [wireCar({ s: 400 })]), at(5000));
    model.push(state(3, [wireCar({ s: 40 })]), 10_000);
    const frame = model.sample(10_000 + RENDER_DELAY_MS);
    expect(frame?.tick).toBeCloseTo(3);
    expect(frame?.cars[0]?.s).toBeCloseTo(10);
  });
});

describe('isPublicState', () => {
  it('carries a running shield and boost to the scene', () => {
    const model = createDisplayModel({ deslotPenaltyMs: 2000 });
    model.push(state(0, [wireCar({ shieldTicks: 30, boostTicks: 0 })]), at(0));
    model.push(state(3, [wireCar({ shieldTicks: 27, boostTicks: 180 })]), at(3));
    const frame = model.sample(at(3) + RENDER_DELAY_MS);
    expect(frame?.cars[0]).toMatchObject({ shielded: true, boosted: true });
  });

  it('accepts a state and refuses anything else', () => {
    expect(isPublicState(state(0, []))).toBe(true);
    expect(isPublicState(null)).toBe(false);
    expect(isPublicState({ phase: 'lobby' })).toBe(false);
  });
});
