// Wire-state helpers shared by the server and the screens (GDD §10): unit conversion, the spawn position, the private
// state derived from the public one and the session total of the clears. Pure: no timers, DOM or I/O.
import {
  BODY_H,
  BODY_W,
  SUBTILE,
  TICKS_PER_SECOND,
  type ClearWire,
  type Element,
  type FirewaterPrivateState,
  type FirewaterPublicState,
} from '../contracts.js';
import { gemTotals, type Cell, type Level } from './level.js';

/** Tiles to wire units: integer sixteenths of a tile. */
export function toWire(tiles: number): number {
  return Math.round(tiles * SUBTILE);
}

/** Simulation steps to whole milliseconds (steps × 1000 / 60, rounded). */
export function stepsToMs(steps: number): number {
  return Math.round((steps * 1000) / TICKS_PER_SECOND);
}

/** Top-left corner, in tiles, of a character body standing on a spawn cell, centred in it. */
export function spawnTopLeft(cell: Cell): [x: number, y: number] {
  const [x, y] = cell;
  return [x + (1 - BODY_W) / 2, y + 1 - BODY_H];
}

/** The total of the final summary (GDD §8): the sum of the latest clear of every level in this room session. */
export function totalClearTimeMs(clears: readonly ClearWire[]): number {
  return clears.reduce((sum, clear) => sum + clear.timeMs, 0);
}

/** What one player's phone receives, derived from the public state and the player's role. */
export function privateStateOf(
  state: FirewaterPublicState,
  level: Level,
  role: Element | null,
): FirewaterPrivateState {
  if (role === null) {
    return {
      role,
      phase: state.phase,
      hearts: 0,
      gems: { collected: 0, total: 0 },
      alive: false,
      respawnMs: 0,
      outcome: state.outcome,
    };
  }
  const character = state.characters[role];
  return {
    role,
    phase: state.phase,
    hearts: character.hearts,
    gems: { collected: character.gems, total: gemTotals(level)[role] },
    alive: character.alive,
    respawnMs: stepsToMs(character.respawnSteps),
    outcome: state.outcome,
  };
}
