import { describe, expect, it } from 'vitest';

import { WIRE_SCALE, type StacklesPublicState } from '../contracts.js';
import { createStateBuffer, RENDER_DELAY_MS } from './display-model.js';

function state(overrides: Partial<StacklesPublicState> = {}, x = 0, y = 0): StacklesPublicState {
  return {
    phase: 'playing',
    level: 1,
    tick: 0,
    cam: 0,
    cp: 0,
    open: false,
    star: { x: 0, y: 0, held: false },
    bodies: [{ id: 1, x: x * WIRE_SCALE, y: y * WIRE_SCALE, d: 0, g: true, gh: false, en: false }],
    players: [],
    ...overrides,
  };
}

describe('state buffer', () => {
  it('has nothing to draw before the first state', () => {
    expect(createStateBuffer().sample(1000)).toBeNull();
  });

  it('draws the only known state as it is', () => {
    const buffer = createStateBuffer();
    buffer.push(state({}, 3, 5), 0);
    expect(buffer.sample(500)?.bodies[0]).toMatchObject({ x: 3, y: 5 });
  });

  it('interpolates between two states, sampled in the past', () => {
    const buffer = createStateBuffer();
    buffer.push(state({}, 0, 0), 0);
    buffer.push(state({}, 2, 0), 50);
    buffer.push(state({}, 4, 0), 100);
    // 100 ms of delay: at now = 175 the buffer shows what was true at 75 ms.
    expect(buffer.sample(75 + RENDER_DELAY_MS)?.bodies[0]?.x).toBeCloseTo(3, 5);
  });

  it('interpolates the camera too', () => {
    const buffer = createStateBuffer();
    buffer.push(state({ cam: 0 }), 0);
    buffer.push(state({ cam: 10 * WIRE_SCALE }), 100);
    expect(buffer.sample(50 + RENDER_DELAY_MS)?.cam).toBeCloseTo(5, 5);
  });

  it('holds the newest state instead of extrapolating', () => {
    const buffer = createStateBuffer();
    buffer.push(state({}, 0, 0), 0);
    buffer.push(state({}, 2, 0), 50);
    expect(buffer.sample(5000)?.bodies[0]?.x).toBe(2);
  });

  it('does not slide a respawning player across the level', () => {
    const buffer = createStateBuffer();
    buffer.push(state({}, 30, 5), 0);
    buffer.push(state({}, 2, 5), 100);
    const early = buffer.sample(20 + RENDER_DELAY_MS)?.bodies[0]?.x;
    const late = buffer.sample(80 + RENDER_DELAY_MS)?.bodies[0]?.x;
    expect(early).toBe(30);
    expect(late).toBe(2);
  });

  it('takes the discrete fields from the nearer state', () => {
    const buffer = createStateBuffer();
    buffer.push(state({ open: false }), 0);
    buffer.push(state({ open: true }), 100);
    expect(buffer.sample(20 + RENDER_DELAY_MS)?.open).toBe(false);
    expect(buffer.sample(90 + RENDER_DELAY_MS)?.open).toBe(true);
  });
});
