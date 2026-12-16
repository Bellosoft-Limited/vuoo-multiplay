// The level editor's model (GDD §7, "Level editor"): pure edits of the `customLevels` field of the room form. One
// level is painted tile by tile and its pieces placed, linked and removed with a tool; every edit returns a new level
// and leaves the old one untouched. Checks are `validateLevel`, the same as the server's, said here in the creator's
// language. Nothing here touches the DOM.
import { formatNumber, type Locale } from '@vuoo/i18n';

import { ROLE_NAME_KEYS, type FirewaterKey } from '../catalogs.js';
import {
  CUSTOM_LEVELS,
  customLevelSchema,
  GRID_H,
  GRID_W,
  LEVEL_NAME_LENGTH,
  MAX_DEVICES,
  MAX_GEMS_PER_ELEMENT,
  MAX_MOVERS,
  type Cell,
  type CustomLevel,
  type DeviceKind,
  type Element,
  type Mover,
  type MoverKind,
} from '../contracts.js';
import {
  isBorderCell,
  MOVER_SIZE_MAX,
  MOVER_SIZE_MIN,
  MOVER_SPEED_MAX,
  MOVER_SPEED_MIN,
  openBorderCells,
  TILES,
  validateLevel,
  type Box,
  type LevelIssue,
  type PieceRef,
  type Tile,
} from '../rules/level.js';

export type Translate = (key: FirewaterKey, params?: Record<string, string | number>) => string;

// ---------------------------------------------------------------------------------------------------------------
// Tools.

/** No tool paints an empty tile: Remove clears a tile with nothing on it. */
export const TILE_TOOLS = ['wall', 'oneWay', 'lava', 'water', 'acid'] as const;
export const PIECE_TOOLS = [
  'fireSpawn',
  'waterSpawn',
  'fireDoor',
  'waterDoor',
  'fireGem',
  'waterGem',
  'lever',
  'button',
  'platform',
  'gate',
] as const;
export const EDIT_TOOLS = ['select', 'remove'] as const;
export const TOOLS = [...TILE_TOOLS, ...PIECE_TOOLS, ...EDIT_TOOLS] as const;
export type TileTool = (typeof TILE_TOOLS)[number];
export type Tool = (typeof TOOLS)[number];

export const TILE_OF_TOOL: Readonly<Record<TileTool, Tile>> = {
  wall: TILES.solid,
  oneWay: TILES.oneWay,
  lava: TILES.lava,
  water: TILES.water,
  acid: TILES.acid,
};

export function isTileTool(tool: Tool): tool is TileTool {
  return (TILE_TOOLS as readonly string[]).includes(tool);
}

/** The lever, button, platform or gate the side panel edits. */
export type Selection = { readonly kind: 'device' | 'mover'; readonly index: number } | null;

export interface Edit {
  readonly level: CustomLevel;
  /** What to select after the edit; absent keeps the selection. */
  readonly selection?: Selection;
  /** A platform or gate was just placed: the next click on the board says where it moves to. */
  readonly pickEnd?: number;
  /** Nothing changed: the edit would break a level rule (GDD §6), such as a piece on another or with no ground. */
  readonly blocked?: true;
}

const BLOCKED = (level: CustomLevel): Edit => ({ level, blocked: true });

/** A new platform's box, and a new gate's: a gate stands tall in a passage. */
export const NEW_MOVER_SIZE: Readonly<Record<MoverKind, readonly [number, number]>> = {
  platform: [3, 1],
  gate: [1, 2],
};
export const NEW_MOVER_SPEED = 2;

// ---------------------------------------------------------------------------------------------------------------
// The field value.

/**
 * A stored or imported level as the format has it now: a level's own time limit is dropped, since every level plays
 * with the room's (Set time).
 */
export function withoutOwnTime(entry: unknown): unknown {
  if (typeof entry !== 'object' || entry === null || !('timeLimitSeconds' in entry)) return entry;
  const rest: Record<string, unknown> = { ...(entry as Record<string, unknown>) };
  delete rest.timeLimitSeconds;
  return rest;
}

/** The levels in the field value; entries that are not a level (pasted by hand) are left out. */
export function parseLevelsValue(value: unknown): CustomLevel[] {
  if (!Array.isArray(value)) return [];
  const levels: CustomLevel[] = [];
  for (const entry of value.slice(0, CUSTOM_LEVELS.max) as unknown[]) {
    const parsed = customLevelSchema.safeParse(withoutOwnTime(entry));
    if (parsed.success) levels.push(parsed.data);
  }
  return levels;
}

/** The field value of a list of levels: empty is no value. */
export function toLevelsValue(levels: readonly CustomLevel[]): CustomLevel[] | undefined {
  return levels.length === 0 ? undefined : levels.map((level) => structuredClone(level));
}

/**
 * Levels in an imported file: a level, a list of levels, or `{ "levels": [...] }`. A level without a name takes
 * `name(n)`, n counting from 1. Anything that is not a level is left out.
 */
export function parseImportedLevels(value: unknown, name: (n: number) => string): CustomLevel[] {
  const entries: unknown[] = Array.isArray(value)
    ? value
    : typeof value === 'object' &&
        value !== null &&
        Array.isArray((value as { levels?: unknown }).levels)
      ? (value as { levels: unknown[] }).levels
      : [value];
  const levels: CustomLevel[] = [];
  for (const entry of entries.slice(0, 50)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const named = 'name' in entry ? entry : { ...entry, name: name(levels.length + 1) };
    const parsed = customLevelSchema.safeParse(withoutOwnTime(named));
    if (parsed.success) levels.push(parsed.data);
  }
  return levels;
}

/**
 * The bytes of the levels in the room-creation request. The server takes at most 16 KB for the whole request
 * (`apps/server/src/http/rooms.ts`), so the levels keep within `LEVELS_BYTE_BUDGET` and leave room for the rest.
 */
export function levelsBytes(levels: readonly CustomLevel[]): number {
  return new TextEncoder().encode(JSON.stringify(levels)).length;
}
export const LEVELS_BYTE_BUDGET = 15_000;

// ---------------------------------------------------------------------------------------------------------------
// New levels.

/** A level id not used by `taken`: `custom-1`, `custom-2`… */
export function freeLevelId(taken: readonly { id: string }[]): string {
  const ids = new Set(taken.map((level) => level.id));
  let n = 1;
  while (ids.has(`custom-${String(n)}`)) n += 1;
  return `custom-${String(n)}`;
}

/** A name of the allowed length: trimmed, cut at the maximum. */
export function levelName(name: string): string {
  return name.trim().slice(0, LEVEL_NAME_LENGTH.max);
}

/** An empty room with a floor, both starts on the left and both doors on the right: valid as it is. */
export function blankLevel(id: string, name: string): CustomLevel {
  const tiles = Array.from({ length: GRID_H }, (_, y) =>
    y === 0 || y >= GRID_H - 2 ? '#'.repeat(GRID_W) : `#${'.'.repeat(GRID_W - 2)}#`,
  );
  return {
    id,
    name: levelName(name),
    tiles,
    spawns: { fire: [2, GRID_H - 3], water: [4, GRID_H - 3] },
    doors: { fire: [27, GRID_H - 3], water: [29, GRID_H - 3] },
    gems: [],
    devices: [],
    movers: [],
  };
}

/** A copy of any level (a built-in one, a saved one) to edit as the creator's own. */
export function copyLevel(
  level: Omit<CustomLevel, 'name'> & { name?: string },
  id: string,
  name: string,
): CustomLevel {
  return { ...structuredClone(level), id, name: levelName(name) };
}

// ---------------------------------------------------------------------------------------------------------------
// Looking things up on the board.

const sameCell = (a: Cell, b: Cell) => a[0] === b[0] && a[1] === b[1];

export function moverBox(mover: Pick<Mover, 'size'>, [x, y]: Cell): Box {
  return { x, y, w: mover.size[0], h: mover.size[1] };
}

function boxHas(box: Box, [x, y]: Cell): boolean {
  return x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
}

export function gemAt(level: CustomLevel, cell: Cell): number {
  return level.gems.findIndex((gem) => sameCell(gem.at, cell));
}

export function deviceAt(level: CustomLevel, cell: Cell): number {
  return level.devices.findIndex((device) => sameCell(device.at, cell));
}

/** The topmost mover whose box, where it starts, covers the cell; -1 for none. */
export function moverAt(level: CustomLevel, cell: Cell): number {
  for (let index = level.movers.length - 1; index >= 0; index -= 1) {
    const mover = level.movers[index];
    if (mover && boxHas(moverBox(mover, mover.from), cell)) return index;
  }
  return -1;
}

/** What a click with Select picks: a lever or button on the cell first, then a platform or gate. */
export function pieceAt(level: CustomLevel, cell: Cell): Selection {
  const device = deviceAt(level, cell);
  if (device >= 0) return { kind: 'device', index: device };
  const mover = moverAt(level, cell);
  return mover >= 0 ? { kind: 'mover', index: mover } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Edits.

function setTile(level: CustomLevel, [x, y]: Cell, tile: Tile): CustomLevel | null {
  const row = level.tiles[y];
  if (row === undefined || x < 0 || x >= row.length || row.charAt(x) === tile) return null;
  const tiles = level.tiles.map((line, rowY) =>
    rowY === y ? `${line.slice(0, x)}${tile}${line.slice(x + 1)}` : line,
  );
  return { ...level, tiles };
}

/** An id for a new lever, button, platform or gate: unique across devices and movers, as the level rules want. */
function freePieceId(level: CustomLevel, prefix: string): string {
  const ids = new Set([...level.devices, ...level.movers].map((piece) => piece.id));
  let n = 1;
  while (ids.has(`${prefix}-${String(n)}`)) n += 1;
  return `${prefix}-${String(n)}`;
}

const elementOf = (tool: string): Element => (tool.startsWith('fire') ? 'fire' : 'water');

/** Keeps a box of `size` inside the grid. */
function clampBox([x, y]: Cell, [w, h]: readonly [number, number]): Cell {
  return [Math.max(0, Math.min(x, GRID_W - w)), Math.max(0, Math.min(y, GRID_H - h))];
}

const issueKey = (issue: LevelIssue): string =>
  JSON.stringify([issue.code, issue.path, issue.params]);

/**
 * Whether an edit breaks a level rule (GDD §6): `next` has an issue `level` did not have, or `moved` (the piece just
 * placed or moved) has any, as it must go where it can stay. A level that came with issues can still be edited; its
 * edits add none. Removing a piece is not checked: it breaks no rule, and the pieces after it change index.
 */
function breaksRule(level: CustomLevel, next: CustomLevel, moved?: PieceRef): boolean {
  const before = new Set(validateLevel(level).map(issueKey));
  return validateLevel(next).some(
    (issue) =>
      (moved !== undefined && issue.path[0] === moved.field && issue.path[1] === moved.key) ||
      !before.has(issueKey(issue)),
  );
}

/** The edit, unless it breaks a level rule. */
function checked(level: CustomLevel, edit: Edit, moved?: PieceRef): Edit {
  return breaksRule(level, edit.level, moved) ? BLOCKED(level) : edit;
}

/**
 * `tile` painted on `cell`, unless it opens the border, which stays wall (GDD §6): refused even in a level that came
 * with its border open, as the rule has one issue for the whole border.
 */
function paint(level: CustomLevel, [x, y]: Cell, tile: Tile): Edit | null {
  const painted = setTile(level, [x, y], tile);
  if (!painted) return null;
  if (tile !== TILES.solid && isBorderCell(x, y)) return BLOCKED(level);
  return checked(level, { level: painted });
}

function placeGem(level: CustomLevel, element: Element, cell: Cell): Edit | null {
  const index = gemAt(level, cell);
  const existing = level.gems[index];
  if (existing?.element === element) {
    return { level: { ...level, gems: level.gems.filter((_, i) => i !== index) } };
  }
  if (existing) {
    const gems = level.gems.map((gem, i) => (i === index ? { element, at: gem.at } : gem));
    return checked(level, { level: { ...level, gems } });
  }
  const count = level.gems.filter((gem) => gem.element === element).length;
  if (count >= MAX_GEMS_PER_ELEMENT) return null;
  const gems = [...level.gems, { element, at: cell }];
  return checked(level, { level: { ...level, gems } }, { field: 'gems', key: level.gems.length });
}

function placeDevice(level: CustomLevel, kind: DeviceKind, cell: Cell): Edit | null {
  const index = deviceAt(level, cell);
  const existing = level.devices[index];
  if (existing) {
    // The same kind selects it; the other kind turns it into one, keeping its links.
    if (existing.kind === kind) return { level, selection: { kind: 'device', index } };
    return {
      level: {
        ...level,
        devices: level.devices.map((device, i) => (i === index ? { ...device, kind } : device)),
      },
      selection: { kind: 'device', index },
    };
  }
  if (level.devices.length >= MAX_DEVICES) return null;
  const device = { id: freePieceId(level, kind), kind, at: cell };
  const added = level.devices.length;
  return checked(
    level,
    {
      level: { ...level, devices: [...level.devices, device] },
      selection: { kind: 'device', index: added },
    },
    { field: 'devices', key: added },
  );
}

function placeMover(level: CustomLevel, kind: MoverKind, cell: Cell): Edit | null {
  const index = moverAt(level, cell);
  if (index >= 0) return { level, selection: { kind: 'mover', index } };
  if (level.movers.length >= MAX_MOVERS) return null;
  const size = NEW_MOVER_SIZE[kind];
  const from = clampBox(cell, size);
  const mover: Mover = {
    id: freePieceId(level, kind),
    kind,
    size: [size[0], size[1]],
    from,
    to: [from[0], from[1]],
    speed: NEW_MOVER_SPEED,
    triggeredBy: [],
  };
  const added = level.movers.length;
  return checked(
    level,
    {
      level: { ...level, movers: [...level.movers, mover] },
      selection: { kind: 'mover', index: added },
      pickEnd: added,
    },
    { field: 'movers', key: added },
  );
}

/** Removes the lever or button and every link to it. */
export function removeDevice(level: CustomLevel, index: number): CustomLevel {
  const device = level.devices[index];
  if (!device) return level;
  return {
    ...level,
    devices: level.devices.filter((_, i) => i !== index),
    movers: level.movers.map((mover) => ({
      ...mover,
      triggeredBy: mover.triggeredBy.filter((id) => id !== device.id),
    })),
  };
}

export function removeMover(level: CustomLevel, index: number): CustomLevel {
  return { ...level, movers: level.movers.filter((_, i) => i !== index) };
}

/**
 * Removes what is on the cell: a gem, else a lever or button, else a platform or gate, else its tile (the cell is left
 * empty), unless a piece needs that tile as its ground or it is part of the border. Starts and doors stay.
 */
function removeAt(level: CustomLevel, cell: Cell): Edit | null {
  const gem = gemAt(level, cell);
  if (gem >= 0) return { level: { ...level, gems: level.gems.filter((_, i) => i !== gem) } };
  const device = deviceAt(level, cell);
  if (device >= 0) return { level: removeDevice(level, device), selection: null };
  const mover = moverAt(level, cell);
  if (mover >= 0) return { level: removeMover(level, mover), selection: null };
  return paint(level, cell, TILES.empty);
}

/**
 * What a click (or a drag, for the tiles and Remove) with `tool` on `cell` does; `null` when nothing changes, and
 * `blocked` when the edit would break a level rule (GDD §6): pieces go on empty tiles with what they need around them,
 * never on another piece, and no tile is painted or cleared from under a piece that needs it.
 */
export function applyTool(level: CustomLevel, tool: Tool, cell: Cell): Edit | null {
  const [x, y] = cell;
  if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return null;
  if (isTileTool(tool)) return paint(level, cell, TILE_OF_TOOL[tool]);
  switch (tool) {
    case 'fireSpawn':
    case 'waterSpawn':
    case 'fireDoor':
    case 'waterDoor': {
      const field = tool.endsWith('Spawn') ? 'spawns' : 'doors';
      const element = elementOf(tool);
      if (sameCell(level[field][element], cell)) return null;
      const next = { ...level, [field]: { ...level[field], [element]: cell } };
      return checked(level, { level: next }, { field, key: element });
    }
    case 'fireGem':
    case 'waterGem':
      return placeGem(level, elementOf(tool), cell);
    case 'lever':
    case 'button':
      return placeDevice(level, tool, cell);
    case 'platform':
    case 'gate':
      return placeMover(level, tool, cell);
    case 'select':
      return { level, selection: pieceAt(level, cell) };
    case 'remove':
      return removeAt(level, cell);
  }
}

/** What a click would take, for the board to draw under the pointer: its tiles, and whether the click does it. */
export interface Placement {
  readonly box: Box;
  readonly free: boolean;
}

/** The tiles a click with `tool` on `cell` takes: a door its tile and the one above, a platform or gate its box. */
function footprint(level: CustomLevel, tool: Tool, [x, y]: Cell): Box {
  if (tool === 'fireDoor' || tool === 'waterDoor') {
    const top = Math.max(0, y - 1);
    return { x, y: top, w: 1, h: y - top + 1 };
  }
  // A platform or gate tool on one selects it; Remove takes one away when no gem or lever is on the cell.
  const onMover =
    tool === 'platform' ||
    tool === 'gate' ||
    (tool === 'remove' && gemAt(level, [x, y]) < 0 && deviceAt(level, [x, y]) < 0);
  const mover = onMover ? level.movers[moverAt(level, [x, y])] : undefined;
  if (mover) return moverBox(mover, mover.from);
  if (tool === 'platform' || tool === 'gate') {
    const [w, h] = NEW_MOVER_SIZE[tool];
    const [fromX, fromY] = clampBox([x, y], [w, h]);
    return { x: fromX, y: fromY, w, h };
  }
  return { x, y, w: 1, h: 1 };
}

/**
 * What a click with `tool` on `cell` takes (the piece it places, moves or removes, or the tile it paints or clears)
 * and whether it does it: `free` is false when the click would break a level rule (another piece there, no ground
 * below, a pool…) or pass a limit. `null` for Select, for Remove with nothing to take away, and outside the grid.
 */
export function placement(level: CustomLevel, tool: Tool, cell: Cell): Placement | null {
  const [x, y] = cell;
  if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H || tool === 'select') return null;
  const edit = applyTool(level, tool, cell);
  if (edit) return { box: footprint(level, tool, cell), free: edit.blocked !== true };
  // Nothing would change: the tile is painted already or the start or door is there (fine), a limit is reached, or
  // there is nothing to remove.
  if (tool === 'remove') return null;
  const free = isTileTool(tool) || tool.endsWith('Spawn') || tool.endsWith('Door');
  return { box: footprint(level, tool, cell), free };
}

/** Where a click sets a platform's or gate's end: its box there, and whether its way there breaks no rule. */
export function endPlacement(level: CustomLevel, index: number, cell: Cell): Placement | null {
  const mover = level.movers[index];
  if (!mover) return null;
  return {
    box: moverBox(mover, endOf(mover, cell)),
    free: setMoverEnd(level, index, cell) !== level,
  };
}

/** The end a click on `cell` sets: along the row or the column of `from`, the box inside the grid. */
function endOf(mover: Mover, [x, y]: Cell): Cell {
  const [fx, fy] = mover.from;
  return clampBox(Math.abs(x - fx) >= Math.abs(y - fy) ? [x, fy] : [fx, y], mover.size);
}

/**
 * Where a platform or gate moves to: the clicked cell becomes the top-left corner of its box at `to`, on the row or
 * the column of `from`, whichever the click is further along. Clicking its own start leaves it still. An end whose way
 * breaks a level rule (over a start or a door) is refused: the level comes back as it was.
 */
export function setMoverEnd(level: CustomLevel, index: number, cell: Cell): CustomLevel {
  const mover = level.movers[index];
  if (!mover) return level;
  const to = endOf(mover, cell);
  const next = {
    ...level,
    movers: level.movers.map((current, i) => (i === index ? { ...current, to } : current)),
  };
  return breaksRule(level, next) ? level : next;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

/**
 * Changes a platform or gate. The size and speed are kept within the level rules, and a box that grows is pulled
 * back inside the grid at both ends. A size that would break a level rule (cover another piece) is refused: the
 * level comes back as it was.
 */
export function updateMover(
  level: CustomLevel,
  index: number,
  change: { width?: number; height?: number; speed?: number },
): CustomLevel {
  const mover = level.movers[index];
  if (!mover) return level;
  const size: [number, number] = [
    change.width === undefined || !Number.isFinite(change.width)
      ? mover.size[0]
      : clamp(Math.round(change.width), MOVER_SIZE_MIN, MOVER_SIZE_MAX),
    change.height === undefined || !Number.isFinite(change.height)
      ? mover.size[1]
      : clamp(Math.round(change.height), MOVER_SIZE_MIN, MOVER_SIZE_MAX),
  ];
  const speed =
    change.speed === undefined || !Number.isFinite(change.speed)
      ? mover.speed
      : clamp(Math.round(change.speed * 2) / 2, MOVER_SPEED_MIN, MOVER_SPEED_MAX);
  const from = clampBox(mover.from, size);
  // `to` keeps its offset along the path; a still mover stays still.
  const still = mover.from[0] === mover.to[0] && mover.from[1] === mover.to[1];
  const to = still ? from : clampBox(mover.to, size);
  const changed: Mover = { ...mover, size, speed, from, to };
  const next = {
    ...level,
    movers: level.movers.map((current, i) => (i === index ? changed : current)),
  };
  return breaksRule(level, next) ? level : next;
}

/** Links a lever or button to a platform or gate, or unlinks it. */
export function setLink(
  level: CustomLevel,
  moverIndex: number,
  deviceId: string,
  linked: boolean,
): CustomLevel {
  const mover = level.movers[moverIndex];
  if (!mover || mover.triggeredBy.includes(deviceId) === linked) return level;
  const triggeredBy = linked
    ? [...mover.triggeredBy, deviceId]
    : mover.triggeredBy.filter((id) => id !== deviceId);
  return {
    ...level,
    movers: level.movers.map((current, i) =>
      i === moverIndex ? { ...current, triggeredBy } : current,
    ),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Words: a piece's label and a broken rule, in the creator's language.

const DEVICE_LABEL_KEYS: Readonly<Record<DeviceKind, FirewaterKey>> = {
  lever: 'firewater.editor.piece.lever',
  button: 'firewater.editor.piece.button',
};
const MOVER_LABEL_KEYS: Readonly<Record<MoverKind, FirewaterKey>> = {
  platform: 'firewater.editor.piece.platform',
  gate: 'firewater.editor.piece.gate',
};

/** "Lever 2", "Gate 1": numbered in level order, as the side panel and the issues name them. */
export function deviceLabel(t: Translate, level: CustomLevel, index: number): string {
  const kind = level.devices[index]?.kind ?? 'lever';
  return t(DEVICE_LABEL_KEYS[kind], { number: index + 1 });
}

export function moverLabel(t: Translate, level: CustomLevel, index: number): string {
  const kind = level.movers[index]?.kind ?? 'platform';
  return t(MOVER_LABEL_KEYS[kind], { number: index + 1 });
}

const PLACE_KEYS: Readonly<Record<'spawns' | 'doors', Record<Element, FirewaterKey>>> = {
  spawns: { fire: 'firewater.editor.piece.fireSpawn', water: 'firewater.editor.piece.waterSpawn' },
  doors: { fire: 'firewater.editor.piece.fireDoor', water: 'firewater.editor.piece.waterDoor' },
};
const GEM_KEYS: Readonly<Record<Element, FirewaterKey>> = {
  fire: 'firewater.editor.piece.fireGem',
  water: 'firewater.editor.piece.waterGem',
};

/** What an issue is about, in words; `null` for the level as a whole. */
function subjectOf(t: Translate, level: CustomLevel, path: LevelIssue['path']): string | null {
  const [field, key] = path;
  if ((field === 'spawns' || field === 'doors') && (key === 'fire' || key === 'water')) {
    return t(PLACE_KEYS[field][key]);
  }
  if (typeof key !== 'number') return null;
  if (field === 'gems') return t(GEM_KEYS[level.gems[key]?.element ?? 'fire']);
  if (field === 'devices') return deviceLabel(t, level, key);
  if (field === 'movers') return moverLabel(t, level, key);
  return null;
}

const ISSUE_KEYS: Readonly<Record<LevelIssue['code'], FirewaterKey>> = {
  ROW_COUNT: 'firewater.editor.issue.grid',
  ROW_LENGTH: 'firewater.editor.issue.grid',
  UNKNOWN_TILE: 'firewater.editor.issue.grid',
  OPEN_BORDER: 'firewater.editor.issue.openBorder',
  OUTSIDE_GRID: 'firewater.editor.issue.outsideGrid',
  IN_POOL: 'firewater.editor.issue.inPool',
  NOT_EMPTY: 'firewater.editor.issue.notEmpty',
  NO_HEADROOM: 'firewater.editor.issue.noHeadroom',
  STANDS_IN_POOL: 'firewater.editor.issue.standsInPool',
  NO_GROUND: 'firewater.editor.issue.noGround',
  ON_MOVER_PATH: 'firewater.editor.issue.onMoverPath',
  OVERLAP: 'firewater.editor.issue.overlap',
  TOO_MANY_GEMS: 'firewater.editor.issue.tooManyGems',
  TOO_MANY_DEVICES: 'firewater.editor.issue.tooManyDevices',
  TOO_MANY_MOVERS: 'firewater.editor.issue.tooManyMovers',
  DUPLICATE_ID: 'firewater.editor.issue.duplicateId',
  MOVER_SIZE: 'firewater.editor.issue.moverSize',
  MOVER_DIAGONAL: 'firewater.editor.issue.moverDiagonal',
  MOVER_LEAVES_GRID: 'firewater.editor.issue.moverLeavesGrid',
  MOVER_SPEED: 'firewater.editor.issue.moverSpeed',
  MOVER_TRIGGER: 'firewater.editor.issue.moverTrigger',
};

/** A broken rule of the level in the creator's language, naming the piece it is about. */
export function issueText(
  t: Translate,
  locale: Locale,
  level: CustomLevel,
  issue: LevelIssue,
): string {
  const params: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(issue.params)) {
    params[name] = typeof value === 'number' ? formatNumber(locale, value) : value;
  }
  params.piece = subjectOf(t, level, issue.path) ?? '';
  if (issue.code === 'ON_MOVER_PATH' && typeof issue.params.mover === 'number') {
    params.mover = moverLabel(t, level, issue.params.mover);
  }
  if (issue.code === 'OVERLAP') {
    params.other = subjectOf(t, level, [issue.params.field ?? '', issue.params.key ?? '']) ?? '';
  }
  if (
    issue.code === 'TOO_MANY_GEMS' &&
    (issue.params.element === 'fire' || issue.params.element === 'water')
  ) {
    params.element = t(ROLE_NAME_KEYS[issue.params.element]);
  }
  return t(ISSUE_KEYS[issue.code], params);
}

/** Where on the board an issue is: the cells to mark. */
export function issueBoxes(level: CustomLevel, issue: LevelIssue): Box[] {
  if (issue.code === 'OPEN_BORDER') {
    return openBorderCells(level).map(([x, y]) => ({ x, y, w: 1, h: 1 }));
  }
  const [field, key] = issue.path;
  const cellBox = ([x, y]: Cell, h = 1): Box => ({ x, y: y - h + 1, w: 1, h });
  if (field === 'spawns' && (key === 'fire' || key === 'water'))
    return [cellBox(level.spawns[key], 2)];
  if (field === 'doors' && (key === 'fire' || key === 'water'))
    return [cellBox(level.doors[key], 2)];
  if (typeof key !== 'number') return [];
  if (field === 'gems') {
    const gem = level.gems[key];
    return gem ? [cellBox(gem.at)] : [];
  }
  if (field === 'devices') {
    const device = level.devices[key];
    return device ? [cellBox(device.at)] : [];
  }
  if (field === 'movers') {
    const mover = level.movers[key];
    return mover ? [moverBox(mover, mover.from), moverBox(mover, mover.to)] : [];
  }
  return [];
}
