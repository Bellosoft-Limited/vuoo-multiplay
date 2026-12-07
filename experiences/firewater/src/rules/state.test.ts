import { describe, expect, it } from 'vitest';

import { firewaterPrivateStateSchema, SUBTILE, type FirewaterPublicState } from '../contracts.js';
import { gemTotals, levelTimeLimitMs } from './level.js';
import { privateStateOf, spawnTopLeft, stepsToMs, toWire, totalClearTimeMs } from './state.js';
import { builtInLevel, lobbyPublicState } from './test-support.js';

const lobbyOf = (levelIndex: number): FirewaterPublicState => {
  const level = builtInLevel(levelIndex);
  return lobbyPublicState({
    level,
    levelIndex,
    hearts: 3,
    timeLimitMs: levelTimeLimitMs(level),
  });
};

describe('wire units', () => {
  it('round tiles to sixteenths and steps to milliseconds', () => {
    expect(toWire(1)).toBe(SUBTILE);
    expect(toWire(2.1)).toBe(34);
    expect(toWire(0.5)).toBe(8);
    expect(stepsToMs(60)).toBe(1000);
    expect(stepsToMs(90)).toBe(1500);
    expect(stepsToMs(1)).toBe(17);
  });

  it('centre the body on its spawn cell, feet on the ground below', () => {
    const [x, y] = spawnTopLeft([2, 15]);
    expect(x).toBeCloseTo(2.1);
    // The body is 1.2 tiles tall: it reaches 0.2 into the cell above, its feet on the top of row 16.
    expect(y).toBeCloseTo(14.8);
    expect(y + 1.2).toBeCloseTo(16);
  });
});

describe('totalClearTimeMs', () => {
  it('sums the latest clear of every level', () => {
    expect(totalClearTimeMs([])).toBe(0);
    expect(
      totalClearTimeMs([
        { levelIndex: 0, timeMs: 1000 },
        { levelIndex: 2, timeMs: 2500 },
      ]),
    ).toBe(3500);
  });
});

describe('privateStateOf', () => {
  it("derives a player's view from the public state", () => {
    const level = builtInLevel(0);
    const state = lobbyOf(0);
    state.phase = 'playing';
    state.characters.fire = {
      ...state.characters.fire,
      alive: false,
      respawnSteps: 45,
      hearts: 2,
      gems: 1,
    };
    const mine = privateStateOf(state, level, 'fire');
    expect(mine).toEqual({
      role: 'fire',
      phase: 'playing',
      hearts: 2,
      // The total follows the level, whose layout may change.
      gems: { collected: 1, total: gemTotals(level).fire },
      alive: false,
      respawnMs: 750,
      outcome: null,
    });
    expect(firewaterPrivateStateSchema.safeParse(mine).success).toBe(true);
  });

  it('gives a participant without a role nothing to play', () => {
    const state = lobbyOf(0);
    const view = privateStateOf(state, builtInLevel(0), null);
    expect(view).toEqual({
      role: null,
      phase: 'lobby',
      hearts: 0,
      gems: { collected: 0, total: 0 },
      alive: false,
      respawnMs: 0,
      outcome: null,
    });
    expect(firewaterPrivateStateSchema.safeParse(view).success).toBe(true);
  });
});
