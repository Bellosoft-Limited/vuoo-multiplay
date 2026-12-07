// Level model (GDD §6): the strict JSON format, the tile legend, grid helpers and `validateLevel`. The schema checks
// the shape; `validateLevel` checks every rule of GDD §6 "Validation". The built-in levels (`levels/`) pass both in the
// unit tests. Pure: no timers, DOM or I/O.
import { z } from 'zod';

import {
  DEFAULT_TIME_LIMIT_SECONDS,
  ELEMENTS,
  GRID_H,
  GRID_W,
  MAX_DEVICES,
  MAX_GEMS_PER_ELEMENT,
  MAX_MOVERS,
  MAX_TIME_LIMIT_SECONDS,
  MIN_TIME_LIMIT_SECONDS,
  type Element,
  type Pool,
} from '../contracts.js';

export { GRID_H, GRID_W, SUBTILE } from '../contracts.js';

// ---------------------------------------------------------------------------------------------------------------
// Tiles.

/** The tile legend (GDD §6). Pools are floor sunk half a tile: a character walks across standing in the liquid. */
export const TILES = {
  empty: '.',
  solid: '#',
  /** Blocks only from above: a character jumps up through it and lands on top. */
  oneWay: '-',
  lava: 'L',
  water: 'W',
  acid: 'A',
} as const;
export type Tile = (typeof TILES)[keyof typeof TILES];
export type PoolTile = typeof TILES.lava | typeof TILES.water | typeof TILES.acid;

const LEGEND: ReadonlySet<string> = new Set(Object.values(TILES));

/** The liquid of each pool tile. */
export const POOL_OF_TILE: Readonly<Record<PoolTile, Pool>> = { L: 'lava', W: 'water', A: 'acid' };

export function isTile(char: string | undefined): char is Tile {
  return char !== undefined && LEGEND.has(char);
}

export function isPoolTile(tile: Tile | undefined): tile is PoolTile {
  return tile === TILES.lava || tile === TILES.water || tile === TILES.acid;
}

/** Ground a character can stand on: solid or one-way. */
export function isGroundTile(
  tile: Tile | undefined,
): tile is typeof TILES.solid | typeof TILES.oneWay {
  return tile === TILES.solid || tile === TILES.oneWay;
}

// ---------------------------------------------------------------------------------------------------------------
// Format. Shape and types only, with loose caps on sizes; the GDD ranges are checked by `validateLevel`, which reports
// them in words.

/** A cell `[x, y]` in tiles, origin at the top left, y pointing down. */
const cellSchema = z.tuple([z.int().min(0).max(255), z.int().min(0).max(255)]);
export type Cell = z.infer<typeof cellSchema>;

const idSchema = z
  .string()
  .min(1)
  .max(32)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'lowercase letters, digits and hyphens');

export const DEVICE_KINDS = ['lever', 'button'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

/** Platforms and gates move the same way; the kind changes only how they are drawn (GDD §5.3). */
export const MOVER_KINDS = ['platform', 'gate'] as const;
export type MoverKind = (typeof MOVER_KINDS)[number];

const gemSchema = z.strictObject({ element: z.enum(ELEMENTS), at: cellSchema });
export type Gem = z.infer<typeof gemSchema>;

/** A lever (Action toggles it) or a hold button (active while a character stands on it); sits on its cell. */
const deviceSchema = z.strictObject({
  id: idSchema,
  kind: z.enum(DEVICE_KINDS),
  at: cellSchema,
});
export type Device = z.infer<typeof deviceSchema>;

/**
 * A solid box of `size` tiles moving in a straight line between `from` and `to` (top-left cells of the box) at
 * `speed` tiles/s: toward `to` while any of its `triggeredBy` devices is active, back toward `from` when none is.
 */
const moverSchema = z.strictObject({
  id: idSchema,
  kind: z.enum(MOVER_KINDS),
  /** `[width, height]` in tiles. */
  size: z.tuple([z.int().min(0).max(255), z.int().min(0).max(255)]),
  from: cellSchema,
  to: cellSchema,
  speed: z.number().min(0).max(1000),
  triggeredBy: z.array(idSchema).max(32),
});
export type Mover = z.infer<typeof moverSchema>;

export const levelSchema = z.strictObject({
  id: idSchema,
  /** `GRID_H` rows of `GRID_W` characters from the legend (`TILES`), top row first. */
  tiles: z.array(z.string().max(64)).max(64),
  /** Where each character appears (and reappears after a death): it stands on this cell. */
  spawns: z.strictObject({ fire: cellSchema, water: cellSchema }),
  /** Each element's door, 1 × 2 tiles; `at` is its lower cell. */
  doors: z.strictObject({ fire: cellSchema, water: cellSchema }),
  gems: z.array(gemSchema).max(64),
  devices: z.array(deviceSchema).max(32),
  movers: z.array(moverSchema).max(32),
  /** Own time limit; the configuration's `timeLimitSeconds` overrides it (GDD §5.6). */
  timeLimitSeconds: z.int().min(0).max(100_000).optional(),
});
export type Level = z.infer<typeof levelSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Grid helpers.

/** The tile at a cell, or `undefined` outside the grid. The grid edges count as solid for the physics. */
export function tileAt(level: Pick<Level, 'tiles'>, x: number, y: number): Tile | undefined {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return undefined;
  if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return undefined;
  const char = level.tiles[y]?.[x];
  return isTile(char) ? char : undefined;
}

/** The pool liquid at a cell, or `null` when the cell is not a pool. */
export function poolAt(level: Pick<Level, 'tiles'>, x: number, y: number): Pool | null {
  const tile = tileAt(level, x, y);
  return isPoolTile(tile) ? POOL_OF_TILE[tile] : null;
}

/** Number of gems of each element in the level (each door's `total`). */
export function gemTotals(level: Pick<Level, 'gems'>): Record<Element, number> {
  const totals: Record<Element, number> = { fire: 0, water: 0 };
  for (const gem of level.gems) totals[gem.element] += 1;
  return totals;
}

/** A box in tiles: top-left cell and size. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Every cell a mover's box covers on its way between `from` and `to`. */
export function moverPathBox(mover: Pick<Mover, 'from' | 'to' | 'size'>): Box {
  const [fromX, fromY] = mover.from;
  const [toX, toY] = mover.to;
  const [w, h] = mover.size;
  return {
    x: Math.min(fromX, toX),
    y: Math.min(fromY, toY),
    w: Math.abs(toX - fromX) + w,
    h: Math.abs(toY - fromY) + h,
  };
}

function boxHasCell(box: Box, x: number, y: number): boolean {
  return x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
}

/** The level's time limit in ms (GDD §5.6): the configured one, else the level's own, else 180 s. */
export function levelTimeLimitMs(
  level: Pick<Level, 'timeLimitSeconds'>,
  configuredSeconds?: number,
): number {
  return (configuredSeconds ?? level.timeLimitSeconds ?? DEFAULT_TIME_LIMIT_SECONDS) * 1000;
}

// ---------------------------------------------------------------------------------------------------------------
// Validation (GDD §6). Not checked: whether a level can be solved.

/** Limits of `validateLevel` beyond the shared ones in `contracts.ts`. */
export const MOVER_SIZE_MIN = 1;
export const MOVER_SIZE_MAX = 8;
export const MOVER_SPEED_MIN = 0.5;
export const MOVER_SPEED_MAX = 8;

/** One broken rule: where (a path into the level JSON) and what, in English. */
export interface LevelIssue {
  path: (string | number)[];
  message: string;
}

const at = ([x, y]: Cell): string => `[${x}, ${y}]`;

/** Every rule of GDD §6 "Validation"; an empty list means the level is valid. */
export function validateLevel(level: Level): LevelIssue[] {
  const issues: LevelIssue[] = [];
  const add = (path: (string | number)[], message: string) => {
    issues.push({ path, message });
  };

  // Exactly 18 rows of 32 characters, all from the legend. The other rules read the grid, so they wait for it.
  if (level.tiles.length !== GRID_H) {
    add(['tiles'], `expected ${GRID_H} rows, found ${level.tiles.length}`);
  }
  level.tiles.forEach((row, y) => {
    if (row.length !== GRID_W) {
      add(['tiles', y], `row ${y}: expected ${GRID_W} characters, found ${row.length}`);
    }
    // The legend is ASCII: one UTF-16 unit per tile.
    let x = 0;
    while (x < row.length && isTile(row.charAt(x))) x += 1;
    if (x < row.length) {
      add(['tiles', y], `row ${y}, column ${x}: "${row.charAt(x)}" is not a tile of the legend`);
    }
  });
  if (issues.length > 0) return issues;

  const moverPaths = level.movers.map((mover) => ({ id: mover.id, box: moverPathBox(mover) }));

  // Spawns and doors: an empty cell with an empty cell above and ground below; not in a pool or on a mover's path.
  // The grid edges are solid, so the bottom row has ground below and the top row has no empty cell above.
  const standing = (path: (string | number)[], what: string, cell: Cell) => {
    const [x, y] = cell;
    const tile = tileAt(level, x, y);
    if (tile === undefined) {
      add(path, `${what} at ${at(cell)} is outside the grid`);
      return;
    }
    if (isPoolTile(tile)) add(path, `${what} at ${at(cell)} is in a pool`);
    else if (tile !== TILES.empty) add(path, `${what} at ${at(cell)} is not on an empty cell`);
    if (tileAt(level, x, y - 1) !== TILES.empty) {
      add(path, `${what} at ${at(cell)} needs an empty cell above`);
    }
    const below = y + 1 < GRID_H ? tileAt(level, x, y + 1) : TILES.solid;
    if (isPoolTile(below)) add(path, `${what} at ${at(cell)} stands in a pool`);
    else if (!isGroundTile(below)) {
      add(path, `${what} at ${at(cell)} needs solid or one-way ground below`);
    }
    for (const mover of moverPaths) {
      if (boxHasCell(mover.box, x, y) || boxHasCell(mover.box, x, y - 1)) {
        add(path, `${what} at ${at(cell)} is on the path of mover "${mover.id}"`);
      }
    }
  };
  for (const element of ELEMENTS) {
    standing(['spawns', element], `${element} spawn`, level.spawns[element]);
    standing(['doors', element], `${element} door`, level.doors[element]);
  }

  // 0–20 gems per element, each on an empty cell.
  const totals = gemTotals(level);
  for (const element of ELEMENTS) {
    if (totals[element] > MAX_GEMS_PER_ELEMENT) {
      add(
        ['gems'],
        `${totals[element]} ${element} gems; at most ${MAX_GEMS_PER_ELEMENT} per element`,
      );
    }
  }
  level.gems.forEach((gem, index) => {
    if (tileAt(level, gem.at[0], gem.at[1]) !== TILES.empty) {
      add(['gems', index, 'at'], `gem ${index} at ${at(gem.at)} is not on an empty cell`);
    }
  });

  // At most 10 devices and 10 movers, unique ids, triggers that name devices.
  if (level.devices.length > MAX_DEVICES) {
    add(['devices'], `${level.devices.length} devices; at most ${MAX_DEVICES}`);
  }
  if (level.movers.length > MAX_MOVERS) {
    add(['movers'], `${level.movers.length} movers; at most ${MAX_MOVERS}`);
  }
  const ids = new Set<string>();
  const unique = (path: (string | number)[], id: string) => {
    if (ids.has(id)) add(path, `id "${id}" is used more than once`);
    ids.add(id);
  };
  level.devices.forEach((device, index) => {
    unique(['devices', index, 'id'], device.id);
  });
  level.movers.forEach((mover, index) => {
    unique(['movers', index, 'id'], mover.id);
  });
  const deviceIds = new Set(level.devices.map((device) => device.id));

  // Devices on empty cells with ground below.
  level.devices.forEach((device, index) => {
    const [x, y] = device.at;
    const path = ['devices', index, 'at'];
    if (tileAt(level, x, y) !== TILES.empty) {
      add(path, `device "${device.id}" at ${at(device.at)} is not on an empty cell`);
    }
    const below = y + 1 < GRID_H ? tileAt(level, x, y + 1) : TILES.solid;
    if (!isGroundTile(below)) {
      add(path, `device "${device.id}" at ${at(device.at)} needs solid or one-way ground below`);
    }
  });

  // Movers: size, a straight path inside the grid, speed and triggers.
  level.movers.forEach((mover, index) => {
    const path = ['movers', index];
    const [w, h] = mover.size;
    if ([w, h].some((side) => side < MOVER_SIZE_MIN || side > MOVER_SIZE_MAX)) {
      add(
        [...path, 'size'],
        `mover "${mover.id}" size must be ${MOVER_SIZE_MIN} to ${MOVER_SIZE_MAX} tiles per side`,
      );
    }
    if (mover.from[0] !== mover.to[0] && mover.from[1] !== mover.to[1]) {
      add(
        [...path, 'to'],
        `mover "${mover.id}" must move along one row or one column (from ${at(mover.from)} to ${at(mover.to)})`,
      );
    }
    for (const end of ['from', 'to'] as const) {
      const [x, y] = mover[end];
      if (x < 0 || y < 0 || x + w > GRID_W || y + h > GRID_H) {
        add([...path, end], `mover "${mover.id}" box at ${at(mover[end])} leaves the grid`);
      }
    }
    if (mover.speed < MOVER_SPEED_MIN || mover.speed > MOVER_SPEED_MAX) {
      add(
        [...path, 'speed'],
        `mover "${mover.id}" speed must be ${MOVER_SPEED_MIN} to ${MOVER_SPEED_MAX} tiles/s`,
      );
    }
    mover.triggeredBy.forEach((id, trigger) => {
      if (!deviceIds.has(id)) {
        add(
          [...path, 'triggeredBy', trigger],
          `mover "${mover.id}" is triggered by "${id}", which is not a device`,
        );
      }
    });
  });

  // The level's own time limit, when present.
  if (
    level.timeLimitSeconds !== undefined &&
    (level.timeLimitSeconds < MIN_TIME_LIMIT_SECONDS ||
      level.timeLimitSeconds > MAX_TIME_LIMIT_SECONDS)
  ) {
    add(
      ['timeLimitSeconds'],
      `time limit must be ${MIN_TIME_LIMIT_SECONDS} to ${MAX_TIME_LIMIT_SECONDS} seconds`,
    );
  }

  return issues;
}
