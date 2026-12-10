// Level model (GDD §6): the tile legend, grid helpers and `validateLevel`, over the strict JSON format in
// `contracts.ts` (re-exported here). The schema checks the shape; `validateLevel` checks every rule of GDD §6
// "Validation". The built-in levels (`levels/`) pass both in the unit tests, and a room's custom levels pass both or the
// room is refused. Pure: no timers, DOM or I/O.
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
  type Cell,
  type Element,
  type Level,
  type Mover,
  type Pool,
} from '../contracts.js';

export { GRID_H, GRID_W, SUBTILE } from '../contracts.js';
export {
  DEVICE_KINDS,
  levelSchema,
  MOVER_KINDS,
  type Cell,
  type Device,
  type DeviceKind,
  type Gem,
  type Level,
  type Mover,
  type MoverKind,
} from '../contracts.js';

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
// Grid helpers.

/** The tile at a cell, or `undefined` outside the grid. The grid edges count as solid for the physics. */
export function tileAt(level: Pick<Level, 'tiles'>, x: number, y: number): Tile | undefined {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return undefined;
  if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return undefined;
  const char = level.tiles[y]?.[x];
  return isTile(char) ? char : undefined;
}

/** A cell of the level's border: its top and bottom rows and its first and last columns. */
export function isBorderCell(x: number, y: number): boolean {
  return x === 0 || y === 0 || x === GRID_W - 1 || y === GRID_H - 1;
}

/** The cells of the border that are not wall, row by row (the border is wall all round, GDD §6). */
export function openBorderCells(level: Pick<Level, 'tiles'>): Cell[] {
  const open: Cell[] = [];
  for (let y = 0; y < GRID_H; y += 1) {
    for (let x = 0; x < GRID_W; x += 1) {
      if (isBorderCell(x, y) && tileAt(level, x, y) !== TILES.solid) open.push([x, y]);
    }
  }
  return open;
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

/** A piece of a level, by where it is in the level JSON. */
export type PieceRef =
  | { readonly field: 'spawns' | 'doors'; readonly key: Element }
  | { readonly field: 'gems' | 'devices' | 'movers'; readonly key: number };

/** The cells a start or a door takes: a start its cell, a door (1 × 2) its cell and the one above. */
function placeCells(field: 'spawns' | 'doors', [x, y]: Cell): Cell[] {
  return field === 'doors'
    ? [
        [x, y],
        [x, y - 1],
      ]
    : [[x, y]];
}

/** The cells of a `w` × `h` box whose top-left cell is (`x`, `y`). */
function boxCells([x, y]: Cell, [w, h]: readonly [number, number]): Cell[] {
  const cells: Cell[] = [];
  for (let dy = 0; dy < h; dy += 1) for (let dx = 0; dx < w; dx += 1) cells.push([x + dx, y + dy]);
  return cells;
}

/**
 * Every piece with the cells it takes at rest, in level order: the starts, the doors, the gems, the levers and buttons,
 * then the platforms and gates, each in its box where it starts.
 */
function pieceCells(
  level: Pick<Level, 'spawns' | 'doors' | 'gems' | 'devices' | 'movers'>,
): { ref: PieceRef; cells: Cell[] }[] {
  return [
    ...(['spawns', 'doors'] as const).flatMap((field) =>
      ELEMENTS.map((element) => ({
        ref: { field, key: element } as const,
        cells: placeCells(field, level[field][element]),
      })),
    ),
    ...level.gems.map((gem, index) => ({
      ref: { field: 'gems', key: index } as const,
      cells: [gem.at],
    })),
    ...level.devices.map((device, index) => ({
      ref: { field: 'devices', key: index } as const,
      cells: [device.at],
    })),
    ...level.movers.map((mover, index) => ({
      ref: { field: 'movers', key: index } as const,
      cells: boxCells(mover.from, mover.size),
    })),
  ];
}

const shareCell = (a: readonly Cell[], b: readonly Cell[]): boolean =>
  a.some(([ax, ay]) => b.some(([bx, by]) => ax === bx && ay === by));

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

/** What a broken rule is about; the subject (a spawn, a door, a gem, a device or a mover) is in the issue's path. */
export const LEVEL_ISSUE_CODES = [
  'ROW_COUNT',
  'ROW_LENGTH',
  'UNKNOWN_TILE',
  'OPEN_BORDER',
  'OUTSIDE_GRID',
  'IN_POOL',
  'NOT_EMPTY',
  'NO_HEADROOM',
  'STANDS_IN_POOL',
  'NO_GROUND',
  'ON_MOVER_PATH',
  'OVERLAP',
  'TOO_MANY_GEMS',
  'TOO_MANY_DEVICES',
  'TOO_MANY_MOVERS',
  'DUPLICATE_ID',
  'MOVER_SIZE',
  'MOVER_DIAGONAL',
  'MOVER_LEAVES_GRID',
  'MOVER_SPEED',
  'MOVER_TRIGGER',
  'TIME_LIMIT',
] as const;
export type LevelIssueCode = (typeof LEVEL_ISSUE_CODES)[number];

/**
 * One broken rule: where (a path into the level JSON), a stable `code` with its `params` (the level editor says it
 * in the creator's language) and the same in English (`message`, for the room-creation refusal and the tests).
 */
export interface LevelIssue {
  path: (string | number)[];
  code: LevelIssueCode;
  params: Readonly<Record<string, number | string>>;
  message: string;
}

const at = ([x, y]: Cell): string => `[${x}, ${y}]`;

/** Every rule of GDD §6 "Validation"; an empty list means the level is valid. */
export function validateLevel(level: Level): LevelIssue[] {
  const issues: LevelIssue[] = [];
  const add = (
    path: (string | number)[],
    code: LevelIssueCode,
    message: string,
    params: LevelIssue['params'] = {},
  ) => {
    issues.push({ path, code, params, message });
  };

  // Exactly 18 rows of 32 characters, all from the legend. The other rules read the grid, so they wait for it.
  if (level.tiles.length !== GRID_H) {
    add(['tiles'], 'ROW_COUNT', `expected ${GRID_H} rows, found ${level.tiles.length}`, {
      expected: GRID_H,
      found: level.tiles.length,
    });
  }
  level.tiles.forEach((row, y) => {
    if (row.length !== GRID_W) {
      add(
        ['tiles', y],
        'ROW_LENGTH',
        `row ${y}: expected ${GRID_W} characters, found ${row.length}`,
        {
          row: y,
          expected: GRID_W,
          found: row.length,
        },
      );
    }
    // The legend is ASCII: one UTF-16 unit per tile.
    let x = 0;
    while (x < row.length && isTile(row.charAt(x))) x += 1;
    if (x < row.length) {
      add(
        ['tiles', y],
        'UNKNOWN_TILE',
        `row ${y}, column ${x}: "${row.charAt(x)}" is not a tile of the legend`,
        { row: y, column: x, tile: row.charAt(x) },
      );
    }
  });
  if (issues.length > 0) return issues;

  // The border is wall all round, as in the built-in levels: one issue for the whole border, wherever it is open.
  const [open] = openBorderCells(level);
  if (open) {
    add(['tiles'], 'OPEN_BORDER', `the border must be wall all round; ${at(open)} is not`);
  }

  const moverPaths = level.movers.map((mover) => ({ id: mover.id, box: moverPathBox(mover) }));

  // Spawns and doors: an empty cell with an empty cell above and ground below; not in a pool or on a mover's path.
  // The grid edges are solid, so the bottom row has ground below and the top row has no empty cell above.
  const standing = (path: (string | number)[], what: string, cell: Cell) => {
    const [x, y] = cell;
    const tile = tileAt(level, x, y);
    if (tile === undefined) {
      add(path, 'OUTSIDE_GRID', `${what} at ${at(cell)} is outside the grid`);
      return;
    }
    if (isPoolTile(tile)) add(path, 'IN_POOL', `${what} at ${at(cell)} is in a pool`);
    else if (tile !== TILES.empty) {
      add(path, 'NOT_EMPTY', `${what} at ${at(cell)} is not on an empty cell`);
    }
    if (tileAt(level, x, y - 1) !== TILES.empty) {
      add(path, 'NO_HEADROOM', `${what} at ${at(cell)} needs an empty cell above`);
    }
    const below = y + 1 < GRID_H ? tileAt(level, x, y + 1) : TILES.solid;
    if (isPoolTile(below)) add(path, 'STANDS_IN_POOL', `${what} at ${at(cell)} stands in a pool`);
    else if (!isGroundTile(below)) {
      add(path, 'NO_GROUND', `${what} at ${at(cell)} needs solid or one-way ground below`);
    }
    moverPaths.forEach((mover, moverIndex) => {
      if (boxHasCell(mover.box, x, y) || boxHasCell(mover.box, x, y - 1)) {
        add(path, 'ON_MOVER_PATH', `${what} at ${at(cell)} is on the path of mover "${mover.id}"`, {
          mover: moverIndex,
        });
      }
    });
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
        'TOO_MANY_GEMS',
        `${totals[element]} ${element} gems; at most ${MAX_GEMS_PER_ELEMENT} per element`,
        { element, count: totals[element], max: MAX_GEMS_PER_ELEMENT },
      );
    }
  }
  level.gems.forEach((gem, index) => {
    if (tileAt(level, gem.at[0], gem.at[1]) !== TILES.empty) {
      add(
        ['gems', index, 'at'],
        'NOT_EMPTY',
        `gem ${index} at ${at(gem.at)} is not on an empty cell`,
      );
    }
  });

  // At most 10 devices and 10 movers, unique ids, triggers that name devices.
  if (level.devices.length > MAX_DEVICES) {
    add(
      ['devices'],
      'TOO_MANY_DEVICES',
      `${level.devices.length} devices; at most ${MAX_DEVICES}`,
      {
        count: level.devices.length,
        max: MAX_DEVICES,
      },
    );
  }
  if (level.movers.length > MAX_MOVERS) {
    add(['movers'], 'TOO_MANY_MOVERS', `${level.movers.length} movers; at most ${MAX_MOVERS}`, {
      count: level.movers.length,
      max: MAX_MOVERS,
    });
  }
  const ids = new Set<string>();
  const unique = (path: (string | number)[], id: string) => {
    if (ids.has(id)) add(path, 'DUPLICATE_ID', `id "${id}" is used more than once`, { id });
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
      add(path, 'NOT_EMPTY', `device "${device.id}" at ${at(device.at)} is not on an empty cell`);
    }
    const below = y + 1 < GRID_H ? tileAt(level, x, y + 1) : TILES.solid;
    if (!isGroundTile(below)) {
      add(
        path,
        'NO_GROUND',
        `device "${device.id}" at ${at(device.at)} needs solid or one-way ground below`,
      );
    }
  });

  // Movers: size, a straight path inside the grid, speed and triggers.
  level.movers.forEach((mover, index) => {
    const path = ['movers', index];
    const [w, h] = mover.size;
    if ([w, h].some((side) => side < MOVER_SIZE_MIN || side > MOVER_SIZE_MAX)) {
      add(
        [...path, 'size'],
        'MOVER_SIZE',
        `mover "${mover.id}" size must be ${MOVER_SIZE_MIN} to ${MOVER_SIZE_MAX} tiles per side`,
        { min: MOVER_SIZE_MIN, max: MOVER_SIZE_MAX },
      );
    }
    if (mover.from[0] !== mover.to[0] && mover.from[1] !== mover.to[1]) {
      add(
        [...path, 'to'],
        'MOVER_DIAGONAL',
        `mover "${mover.id}" must move along one row or one column (from ${at(mover.from)} to ${at(mover.to)})`,
      );
    }
    for (const end of ['from', 'to'] as const) {
      const [x, y] = mover[end];
      if (x < 0 || y < 0 || x + w > GRID_W || y + h > GRID_H) {
        add(
          [...path, end],
          'MOVER_LEAVES_GRID',
          `mover "${mover.id}" box at ${at(mover[end])} leaves the grid`,
        );
      }
    }
    if (mover.speed < MOVER_SPEED_MIN || mover.speed > MOVER_SPEED_MAX) {
      add(
        [...path, 'speed'],
        'MOVER_SPEED',
        `mover "${mover.id}" speed must be ${MOVER_SPEED_MIN} to ${MOVER_SPEED_MAX} tiles/s`,
        { min: MOVER_SPEED_MIN, max: MOVER_SPEED_MAX },
      );
    }
    mover.triggeredBy.forEach((id, trigger) => {
      if (!deviceIds.has(id)) {
        add(
          [...path, 'triggeredBy', trigger],
          'MOVER_TRIGGER',
          `mover "${mover.id}" is triggered by "${id}", which is not a device`,
          { device: id },
        );
      }
    });
  });

  // No two pieces on the same cell. A start or a door on a platform's or gate's way is ON_MOVER_PATH already.
  const pieces = pieceCells(level);
  const isPlace = (ref: PieceRef) => ref.field === 'spawns' || ref.field === 'doors';
  const describe = (ref: PieceRef): string => {
    switch (ref.field) {
      case 'spawns':
        return `${ref.key} spawn`;
      case 'doors':
        return `${ref.key} door`;
      case 'gems':
        return `gem ${ref.key}`;
      case 'devices':
        return `device "${level.devices[ref.key]?.id ?? ''}"`;
      case 'movers':
        return `mover "${level.movers[ref.key]?.id ?? ''}"`;
    }
  };
  pieces.forEach((piece, index) => {
    const other = pieces
      .slice(0, index)
      .find(
        (earlier) =>
          !(isPlace(piece.ref) && earlier.ref.field === 'movers') &&
          !(piece.ref.field === 'movers' && isPlace(earlier.ref)) &&
          shareCell(earlier.cells, piece.cells),
      );
    if (!other) return;
    const { field, key } = piece.ref;
    add(
      field === 'gems' || field === 'devices' ? [field, key, 'at'] : [field, key],
      'OVERLAP',
      `${describe(piece.ref)} overlaps ${describe(other.ref)}`,
      { field: other.ref.field, key: other.ref.key },
    );
  });

  // The level's own time limit, when present.
  if (
    level.timeLimitSeconds !== undefined &&
    (level.timeLimitSeconds < MIN_TIME_LIMIT_SECONDS ||
      level.timeLimitSeconds > MAX_TIME_LIMIT_SECONDS)
  ) {
    add(
      ['timeLimitSeconds'],
      'TIME_LIMIT',
      `time limit must be ${MIN_TIME_LIMIT_SECONDS} to ${MAX_TIME_LIMIT_SECONDS} seconds`,
      { min: MIN_TIME_LIMIT_SECONDS, max: MAX_TIME_LIMIT_SECONDS },
    );
  }

  return issues;
}
