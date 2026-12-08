import { describe, expect, it } from 'vitest';

import { SUBTILE, TICKS_PER_SECOND, type FirewaterPublicState } from '../contracts.js';
import { levelTimeLimitMs } from '../rules/level.js';
import { builtInLevel, lobbyPublicState } from '../rules/test-support.js';
import { createStateBuffer, RENDER_DELAY_MS, viewOf } from './interpolation.js';

const MS_PER_TICK = 1000 / TICKS_PER_SECOND;
const level = builtInLevel(1);
const base = lobbyPublicState({
  level,
  levelIndex: 1,
  hearts: 3,
  timeLimitMs: levelTimeLimitMs(level),
});

/** A playing state at `tick`, with Fire at `x` tiles (`alive` and other overrides as given). */
function at(
  tick: number,
  fire: Partial<FirewaterPublicState['characters']['fire']> = {},
  overrides: Partial<FirewaterPublicState> = {},
): FirewaterPublicState {
  return {
    ...base,
    phase: 'playing',
    attempt: 1,
    tick,
    characters: { ...base.characters, fire: { ...base.characters.fire, ...fire } },
    ...overrides,
  };
}

/** Local time at which the buffer draws `tick`, for states that arrived exactly on time from `t0` at `tick0`. */
const drawTimeOf = (tick: number, t0: number, tick0: number) =>
  t0 + (tick - tick0) * MS_PER_TICK + RENDER_DELAY_MS;

describe('state buffer', () => {
  it('has nothing to draw before the first state', () => {
    expect(createStateBuffer().sample(0)).toBeNull();
  });

  it('draws about 80 ms in the past, interpolating characters and movers', () => {
    const buffer = createStateBuffer();
    buffer.push(
      at(
        300,
        { x: 2 * SUBTILE },
        {
          movers: [
            [0, 160],
            [0, 0],
          ],
        },
      ),
      1000,
    );
    buffer.push(
      at(
        303,
        { x: 5 * SUBTILE },
        {
          movers: [
            [48, 160],
            [0, 0],
          ],
        },
      ),
      1050,
    );
    const view = buffer.sample(drawTimeOf(301.5, 1000, 300));
    expect(view?.tick).toBeCloseTo(301.5);
    expect(view?.characters.fire.x).toBeCloseTo(3.5);
    // 3 tiles in 3 steps: 60 tiles per second.
    expect(view?.characters.fire.vx).toBeCloseTo(60);
    expect(view?.movers[0]?.[0]).toBeCloseTo(1.5);
    expect(view?.movers[0]?.[1]).toBeCloseTo(10);
    // Right after the newest state arrived, the buffer still draws the older one.
    expect(buffer.sample(1050)?.characters.fire.x).toBe(2);
  });

  it('holds the first and the newest states at the ends of the timeline', () => {
    const buffer = createStateBuffer();
    buffer.push(at(300, { x: 2 * SUBTILE }), 1000);
    buffer.push(at(303, { x: 5 * SUBTILE }), 1050);
    expect(buffer.sample(0)?.characters.fire.x).toBe(2);
    expect(buffer.sample(10_000)?.characters.fire.x).toBe(5);
    expect(buffer.sample(10_000)?.tick).toBe(303);
    expect(buffer.latest()?.tick).toBe(303);
  });

  it('keeps a character visible up to its death, then hides it', () => {
    const buffer = createStateBuffer();
    buffer.push(at(300, { x: 2 * SUBTILE }), 1000);
    buffer.push(at(303, { x: 3 * SUBTILE, alive: false, respawnSteps: 90 }), 1050);
    const before = buffer.sample(drawTimeOf(302, 1000, 300));
    expect(before?.characters.fire.alive).toBe(true);
    expect(before?.characters.fire.x).toBeCloseTo(2 + 2 / 3);
    const after = buffer.sample(drawTimeOf(303.2, 1000, 300));
    expect(after?.characters.fire.alive).toBe(false);
    // The body stays where it died, for the vanish effect.
    expect(after?.characters.fire.x).toBe(3);
  });

  it('snaps a respawned character to its spawn, never sliding across the level', () => {
    const buffer = createStateBuffer();
    buffer.push(at(300, { x: 25 * SUBTILE, alive: false, respawnSteps: 2 }), 1000);
    buffer.push(at(303, { x: 2 * SUBTILE, alive: true }), 1050);
    const xs: number[] = [];
    for (const tick of [300.1, 300.9, 301.5, 301.9, 302.1, 302.5, 302.9, 303.5]) {
      const view = buffer.sample(drawTimeOf(tick, 1000, 300));
      const fire = view?.characters.fire;
      expect(fire?.alive).toBe(tick >= 302);
      if (fire?.alive) xs.push(fire.x);
    }
    expect(new Set(xs)).toEqual(new Set([2]));
  });

  it('jumps instead of tweening a move too long to be a step', () => {
    const buffer = createStateBuffer();
    buffer.push(at(300, { x: 2 * SUBTILE }), 1000);
    buffer.push(at(303, { x: 20 * SUBTILE }), 1050);
    expect(buffer.sample(drawTimeOf(301, 1000, 300))?.characters.fire.x).toBe(2);
    expect(buffer.sample(drawTimeOf(302.5, 1000, 300))?.characters.fire.x).toBe(20);
  });

  it('does not blend across a restart or a new level', () => {
    const buffer = createStateBuffer();
    buffer.push(
      at(
        300,
        { x: 10 * SUBTILE },
        {
          movers: [
            [0, 0],
            [0, 0],
          ],
        },
      ),
      1000,
    );
    buffer.push(
      at(
        303,
        { x: 11 * SUBTILE },
        {
          attempt: 2,
          movers: [
            [64, 0],
            [0, 0],
          ],
        },
      ),
      1050,
    );
    const view = buffer.sample(drawTimeOf(301.5, 1000, 300));
    expect(view?.attempt).toBe(1);
    expect(view?.characters.fire.x).toBe(10);
    expect(view?.movers[0]?.[0]).toBe(0);
  });

  it('replaces a state with a newer one of the same tick (the lobby, a pause)', () => {
    const buffer = createStateBuffer();
    buffer.push(base, 1000);
    const seated = {
      ...base,
      roles: { fire: { participantId: 'p-ana', nickname: 'Ana', online: true }, water: null },
    };
    buffer.push(seated, 5000);
    expect(buffer.sample(6000)?.roles.fire?.nickname).toBe('Ana');
  });

  it('starts over when the tick goes back (a new room session)', () => {
    const buffer = createStateBuffer();
    buffer.push(at(5000, { x: 9 * SUBTILE }), 1000);
    buffer.push(at(10, { x: 3 * SUBTILE }), 2000);
    expect(buffer.sample(2100)?.tick).toBe(10);
    expect(buffer.sample(2100)?.characters.fire.x).toBe(3);
  });

  it('re-synchronises its clock after a pause, and interpolates again', () => {
    const buffer = createStateBuffer();
    buffer.push(at(300, { x: 2 * SUBTILE }), 1000);
    buffer.push(at(303, { x: 3 * SUBTILE }), 1050);
    // A minute later the level resumes: the ticks carry on from where they stopped.
    buffer.push(at(306, { x: 4 * SUBTILE }), 61_000);
    buffer.push(at(309, { x: 6 * SUBTILE }), 61_050);
    const view = buffer.sample(drawTimeOf(307.5, 61_000, 306));
    expect(view?.characters.fire.x).toBeCloseTo(5);
  });

  it('remembers the last "go" and interpolates the running clock', () => {
    const buffer = createStateBuffer();
    buffer.push(at(277, {}, { phase: 'countdown', countdownEndTick: 280, clockMs: 180_000 }), 1000);
    buffer.push(at(283, {}, { clockMs: 179_950 }), 1100);
    buffer.push(at(286, {}, { clockMs: 179_900 }), 1150);
    const view = buffer.sample(drawTimeOf(284.5, 1000, 277));
    expect(view?.phase).toBe('playing');
    expect(view?.goTick).toBe(280);
    expect(view?.clockMs).toBeCloseTo(179_925);
  });

  it('turns one state into tiles as is', () => {
    const view = viewOf(
      at(
        42,
        { x: 40, y: 24 },
        {
          movers: [
            [32, 48],
            [0, 16],
          ],
        },
      ),
    );
    expect(view.characters.fire).toMatchObject({ x: 2.5, y: 1.5, vx: 0, vy: 0, alive: true });
    expect(view.movers).toEqual([
      [2, 3],
      [0, 1],
    ]);
    expect(view.tick).toBe(42);
  });
});
