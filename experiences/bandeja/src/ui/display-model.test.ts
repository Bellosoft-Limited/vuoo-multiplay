import { describe, expect, it } from 'vitest';

import type { BandejaPublicState } from '../contracts.js';
import { createDisplayModel, isPublicState, RENDER_DELAY_MS } from './display-model.js';

const MS_PER_TICK = 1000 / 60;

function state(overrides: Partial<BandejaPublicState> = {}): BandejaPublicState {
  return {
    phase: 'playing',
    matchId: 1,
    tick: 0,
    phaseEndTick: null,
    remainingMs: 60_000,
    panel: 'zigzag',
    seats: { left: null, right: null },
    bar: { left: 100, right: 100, atLimit: false },
    ball: { x: 500, y: 130, graceEndTick: null },
    lowerBar: false,
    lostCause: null,
    lostHole: null,
    target: 0,
    score: 0,
    elapsedTicks: 0,
    targetsTotal: 5,
    result: null,
    leaderboard: [],
    ...overrides,
  };
}

describe('bandeja display model', () => {
  it('recognises a public state', () => {
    expect(isPublicState(state())).toBe(true);
    expect(isPublicState(null)).toBe(false);
    expect(isPublicState({ phase: 'lobby', tick: 0 })).toBe(false);
  });

  it('samples nothing before the first state', () => {
    expect(createDisplayModel().sample(0)).toBeNull();
  });

  it('blends the bar and the ball between two states, about 45 ms in the past', () => {
    const model = createDisplayModel();
    model.push(state({ tick: 0 }), 1000);
    model.push(
      state({
        tick: 3,
        bar: { left: 160, right: 100, atLimit: false },
        ball: { x: 530, y: 140, graceEndTick: null },
      }),
      1000 + 3 * MS_PER_TICK,
    );
    // Halfway between the two states, once the render delay is taken off.
    const frame = model.sample(1000 + RENDER_DELAY_MS + 1.5 * MS_PER_TICK);
    expect(frame?.tick).toBeCloseTo(1.5);
    expect(frame?.bar.left).toBeCloseTo(130);
    expect(frame?.bar.right).toBe(100);
    expect(frame?.ball?.x).toBeCloseTo(515);
    expect(frame?.state.tick).toBe(0);
  });

  it('does not slide a ball that was replaced by a new one after a point', () => {
    const model = createDisplayModel();
    model.push(state({ tick: 0, ball: { x: 200, y: 400, graceEndTick: null } }), 1000);
    model.push(
      state({ tick: 3, score: 1, ball: { x: 500, y: 130, graceEndTick: null } }),
      1000 + 3 * MS_PER_TICK,
    );
    const early = model.sample(1000 + RENDER_DELAY_MS + 0.5 * MS_PER_TICK);
    const late = model.sample(1000 + RENDER_DELAY_MS + 2.5 * MS_PER_TICK);
    expect(early?.ball?.x).toBe(200);
    expect(late?.ball?.x).toBe(500);
  });

  it('holds the newest state when the stream stops, and replaces a state of the same tick', () => {
    const model = createDisplayModel();
    model.push(state({ tick: 10, phase: 'lobby', ball: null }), 1000);
    model.push(
      state({
        tick: 10,
        phase: 'lobby',
        ball: null,
        seats: { left: null, right: null },
        score: 0,
        matchId: 2,
      }),
      1500,
    );
    const frame = model.sample(5000);
    expect(frame?.state.matchId).toBe(2);
    expect(frame?.ball).toBeNull();
  });

  it('re-synchronises after the loop stood still in the lobby', () => {
    const model = createDisplayModel();
    model.push(state({ tick: 10, phase: 'lobby' }), 1000);
    // The match starts 5 s later; the simulation time went on from tick 10.
    model.push(state({ tick: 11, bar: { left: 100, right: 100, atLimit: false } }), 6000);
    model.push(
      state({ tick: 14, bar: { left: 160, right: 100, atLimit: false } }),
      6000 + 3 * MS_PER_TICK,
    );
    const frame = model.sample(6000 + RENDER_DELAY_MS + 1.5 * MS_PER_TICK);
    expect(frame?.tick).toBeCloseTo(12.5);
    expect(frame?.bar.left).toBeCloseTo(130);
  });

  it('starts over when a new instance begins at an earlier tick', () => {
    const model = createDisplayModel();
    model.push(state({ tick: 900 }), 1000);
    model.push(state({ tick: 0, matchId: 0, phase: 'lobby' }), 2000);
    expect(model.sample(2000 + RENDER_DELAY_MS)?.state.tick).toBe(0);
  });
});
