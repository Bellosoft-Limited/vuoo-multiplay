// Level data and simulation constants. Units are tiles (1 tile = 64 px on the Display); time is in
// fixed steps of 1/60 s. Pure data: no timers, DOM or I/O.

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CrateSpec extends Rect {
  /** Number of players that must push together to move the crate. */
  weight: number;
}

export interface LevelData {
  /** Level size in tiles. */
  width: number;
  height: number;
  /** Width of the shared camera window in tiles; its edges are walls for players. */
  viewWidth: number;
  /** Static solid blocks (terrain), axis-aligned. */
  solids: readonly Rect[];
  /** Checkpoints in order; index 0 is the start. `x`/`y` is the spawn point (feet position). */
  checkpoints: readonly { x: number; y: number }[];
  crates: readonly CrateSpec[];
  /** Golden star start (top-left of its box). */
  star: { x: number; y: number };
  gate: Rect;
  /** Fall policy: back to the last checkpoint for the faller only, or the whole group to the start. */
  restart: 'checkpoint' | 'all';
}

export const STEP_DT = 1 / 60;

export const PLAYER_W = 0.8;
export const PLAYER_H = 0.9;
export const STAR_SIZE = 0.6;

/** Feel numbers: ours, tuned in playtests (never copied from another game). */
export const MAX_SPEED = 4.5;
export const ACCEL = 40;
export const FRICTION = 50;
export const GRAVITY = 60;
export const MAX_FALL = 20;
export const JUMP_SPEED = 13.4;
/** Jump still allowed this many steps after leaving a ledge (~100 ms). */
export const COYOTE_STEPS = 6;
/** A jump pressed this many steps before landing still counts (~150 ms). */
export const JUMP_BUFFER_STEPS = 9;
/** Camera follows the group at most this fast (tiles per second). */
export const CAMERA_SPEED = 6;
/** Falling this far below the level counts as a fall. */
export const FALL_MARGIN = 2;
