// Level data for the first world (Playroom). Authoring format is plain data in tile units; the
// validated, Tiled-converted format arrives with the content stage.
import { PLAYER_H, PLAYER_W, type LevelData } from './level.js';

/** Playroom 1: push the crate to the ledge, stack to reach the star, jump the gap, everybody through the gate. */
export const PLAYROOM_1: LevelData = {
  width: 48,
  height: 14,
  viewWidth: 16,
  solids: [
    { x: 0, y: 12, w: 30, h: 3 },
    { x: 31.5, y: 12, w: 16.5, h: 3 },
    // Ledge with the star: one jump is not enough, a crate or a stack of two is.
    { x: 14, y: 10.1, w: 5, h: 1.9 },
  ],
  checkpoints: [
    { x: 1.5, y: 12 },
    { x: 21, y: 12 },
  ],
  crates: [{ x: 9, y: 11, w: 1, h: 1, weight: 1 }],
  star: { x: 16.2, y: 9.5 },
  gate: { x: 44, y: 10, w: 1.6, h: 2 },
  restart: 'checkpoint',
};

/** Levels in play order; a session cycles through them. */
export const LEVELS: readonly LevelData[] = [PLAYROOM_1];

/** Width of the row in which a full group of eight spawns, left to right from a checkpoint. */
export const SPAWN_ROW_WIDTH = 8 * (PLAYER_W + 0.1);
export const SPAWN_ROW_HEIGHT = PLAYER_H;
