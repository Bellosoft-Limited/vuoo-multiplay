// Pure model of the panel editor of the room-creation form (GDD §6, "Panel editor"): the panel being drawn and every
// edit the mouse makes to it (place, move, resize, erase, turn a hole into a target and back), each one clamped to
// where the piece can be, plus the mapping from the board's pixels to the panel space. It only helps to fill the
// `panel` field: `validatePanel` lists what is still wrong, and the server validates the configuration again.
import { z } from 'zod';

import { PANEL_SPACE, panelNameSchema, panelSpecSchema } from '../contracts.js';
import {
  PANEL_LIMITS,
  type BarrierTuple,
  type HoleTuple,
  type MoverTuple,
  type PanelSpec,
} from '../rules/panel.js';
import { BAR_MAX, type Point } from '../rules/physics.js';
import { FRAME, SCENE_SIZE } from './scene.js';

/** What a click places. `erase` removes what it touches. */
export const EDITOR_TOOLS = ['target', 'trap', 'bomb', 'barrier', 'mover', 'erase'] as const;
export type EditorTool = (typeof EDITOR_TOOLS)[number];

/** The panel being drawn: plain arrays, so every edit returns a new one. */
export interface EditorPanel {
  /** The name typed for it, as typed: it names the room's panel and the panel saved in the browser. */
  name: string;
  holeRadius: number;
  holes: HoleTuple[];
  targets: number[];
  bombs: HoleTuple[];
  barriers: BarrierTuple[];
  movers: MoverTuple[];
}

/** A piece of the panel, by its list and index. */
export interface PieceRef {
  kind: 'hole' | 'bomb' | 'barrier' | 'mover';
  index: number;
}

/** Where a piece was grabbed: its body moves it; an end of a barrier or of a moving hole's track resizes it. */
export type Grip = 'body' | 'start' | 'end';

export interface Hit extends PieceRef {
  grip: Grip;
}

/** Positions snap to this grid, so pieces line up. */
export const SNAP = 10;
/** A new barrier is this long; a new moving hole travels this far. */
export const NEW_BARRIER_LENGTH = 160;
export const NEW_MOVER_TRAVEL = 300;
/** The radius of a new panel. */
export const DEFAULT_RADIUS = 32;
/** How close to a barrier or to a track's line a click must be to grab it. */
const GRAB = 18;
/** How close to an end of a barrier or of a track grabs that end. */
const END_GRAB = 22;

export function emptyPanel(holeRadius = DEFAULT_RADIUS, name = ''): EditorPanel {
  return { name, holeRadius, holes: [], targets: [], bombs: [], barriers: [], movers: [] };
}

/** A copy of `panel` to edit (a preset, or the field's value). */
export function editorPanelOf(panel: PanelSpec): EditorPanel {
  return {
    name: panel.name ?? '',
    holeRadius: panel.holeRadius,
    holes: [...panel.holes],
    targets: [...panel.targets],
    bombs: [...(panel.bombs ?? [])],
    barriers: [...(panel.barriers ?? [])],
    movers: [...(panel.movers ?? [])],
  };
}

/** A drawing in progress: a panel that may still lack holes and targets. */
export const panelDraftSchema = panelSpecSchema.extend({
  holes: panelSpecSchema.shape.holes.unwrap().array().max(PANEL_LIMITS.maxHoles),
  targets: z.array(z.int().min(0)).max(PANEL_LIMITS.maxTargets),
});

/** The field's value as a panel to edit; anything that is not a panel, or a drawing of one, starts an empty one. */
export function parsePanelValue(value: unknown): EditorPanel {
  const parsed = panelDraftSchema.safeParse(value);
  return parsed.success ? editorPanelOf(parsed.data) : emptyPanel();
}

/** Nothing drawn: no hole and no obstacle. */
export function isEmpty(panel: EditorPanel): boolean {
  return (
    panel.holes.length + panel.bombs.length + panel.barriers.length + panel.movers.length === 0
  );
}

/** A name as the panel keeps it: trimmed; `null` when it is empty or too long. */
export function panelName(name: string): string | null {
  const parsed = panelNameSchema.safeParse(name);
  return parsed.success ? parsed.data : null;
}

/**
 * The field's value: `null` (no custom panel) when nothing is drawn; the name only when it is a valid one; obstacle
 * lists only when they have something. A drawing without holes is kept too, so nothing drawn is lost; the editor and
 * the server say it needs a target.
 */
export function toPanelValue(panel: EditorPanel): PanelSpec | null {
  if (isEmpty(panel)) return null;
  const name = panelName(panel.name);
  const value: PanelSpec = {
    ...(name === null ? {} : { name }),
    holeRadius: panel.holeRadius,
    holes: panel.holes,
    targets: panel.targets,
  };
  if (panel.bombs.length > 0) value.bombs = panel.bombs;
  if (panel.barriers.length > 0) value.barriers = panel.barriers;
  if (panel.movers.length > 0) value.movers = panel.movers;
  return value;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const snap = (value: number) => Math.round(value / SNAP) * SNAP;

/** The range of the centre of a hole, a bomb or a moving hole of radius `r`: inside the panel, above the band. */
function pitRange(r: number) {
  return {
    minX: Math.ceil(r / SNAP) * SNAP,
    maxX: Math.floor((PANEL_SPACE.width - r) / SNAP) * SNAP,
    minY: Math.ceil((PANEL_LIMITS.bottomBand + r) / SNAP) * SNAP,
    maxY: Math.floor(Math.min(BAR_MAX, PANEL_SPACE.height - r) / SNAP) * SNAP,
  };
}

function pitAt(point: Point, r: number): HoleTuple {
  const range = pitRange(r);
  return [
    clamp(snap(point.x), range.minX, range.maxX),
    clamp(snap(point.y), range.minY, range.maxY),
  ];
}

const BARRIER_MIN_X = PANEL_LIMITS.barrierMargin;
const BARRIER_MAX_X = PANEL_SPACE.width - PANEL_LIMITS.barrierMargin;

/** A barrier from `bottom` to `top` at `x`, kept inside the panel, above the band and within the lengths. */
function barrierOf(x: number, a: number, b: number): BarrierTuple {
  const { bottomBand, minBarrierLength, maxBarrierLength } = PANEL_LIMITS;
  let bottom = clamp(snap(Math.min(a, b)), bottomBand, PANEL_SPACE.height - minBarrierLength);
  let top = clamp(snap(Math.max(a, b)), bottom + minBarrierLength, PANEL_SPACE.height);
  if (top - bottom > maxBarrierLength) {
    if (b >= a) top = bottom + maxBarrierLength;
    else bottom = top - maxBarrierLength;
  }
  return [clamp(snap(x), BARRIER_MIN_X, BARRIER_MAX_X), bottom, top];
}

/** A moving hole's track at `y` between `a` and `b`, kept inside the panel and at least the shortest travel. */
function moverOf(y: number, a: number, b: number, r: number): MoverTuple {
  const range = pitRange(r);
  const travel = PANEL_LIMITS.minMoverTravel;
  const left = clamp(snap(Math.min(a, b)), range.minX, range.maxX - travel);
  const right = clamp(snap(Math.max(a, b)), left + travel, range.maxX);
  return [clamp(snap(y), range.minY, range.maxY), left, right];
}

/** The piece under `point` (in panel space), the last drawn first; `null` on empty panel. */
export function hitTest(panel: EditorPanel, point: Point): Hit | null {
  const r = panel.holeRadius;
  const near = (x: number, y: number, reach: number) =>
    Math.hypot(point.x - x, point.y - y) <= reach;
  for (let index = panel.barriers.length - 1; index >= 0; index -= 1) {
    const [x, bottom, top] = panel.barriers[index] ?? [0, 0, 0];
    if (near(x, top, END_GRAB)) return { kind: 'barrier', index, grip: 'end' };
    if (near(x, bottom, END_GRAB)) return { kind: 'barrier', index, grip: 'start' };
    if (Math.abs(point.x - x) <= GRAB && point.y >= bottom && point.y <= top) {
      return { kind: 'barrier', index, grip: 'body' };
    }
  }
  for (let index = panel.bombs.length - 1; index >= 0; index -= 1) {
    const [x, y] = panel.bombs[index] ?? [0, 0];
    if (near(x, y, r)) return { kind: 'bomb', index, grip: 'body' };
  }
  for (let index = panel.holes.length - 1; index >= 0; index -= 1) {
    const [x, y] = panel.holes[index] ?? [0, 0];
    if (near(x, y, r)) return { kind: 'hole', index, grip: 'body' };
  }
  for (let index = panel.movers.length - 1; index >= 0; index -= 1) {
    const [y, left, right] = panel.movers[index] ?? [0, 0, 0];
    if (near(left, y, r)) return { kind: 'mover', index, grip: 'start' };
    if (near(right, y, r)) return { kind: 'mover', index, grip: 'end' };
    if (Math.abs(point.y - y) <= Math.max(GRAB, r / 2) && point.x >= left && point.x <= right) {
      return { kind: 'mover', index, grip: 'body' };
    }
  }
  return null;
}

/** Whether the panel already holds as many pieces of that tool as it may. */
export function isFull(panel: EditorPanel, tool: EditorTool): boolean {
  const L = PANEL_LIMITS;
  switch (tool) {
    case 'target':
      return panel.holes.length >= L.maxHoles || panel.targets.length >= L.maxTargets;
    case 'trap':
      return panel.holes.length >= L.maxHoles;
    case 'bomb':
      return panel.bombs.length >= L.maxBombs;
    case 'barrier':
      return panel.barriers.length >= L.maxBarriers;
    case 'mover':
      return panel.movers.length >= L.maxMovers;
    case 'erase':
      return false;
  }
}

/**
 * Places a new piece of `tool` at `point`: a target lights up after the targets already placed. Returns the new panel
 * and the piece, or `null` when the tool places nothing or the panel is full.
 */
export function placePiece(
  panel: EditorPanel,
  tool: EditorTool,
  point: Point,
): { panel: EditorPanel; piece: PieceRef } | null {
  if (tool === 'erase' || isFull(panel, tool)) return null;
  const r = panel.holeRadius;
  switch (tool) {
    case 'target':
    case 'trap': {
      const index = panel.holes.length;
      const targets = tool === 'target' ? [...panel.targets, index] : panel.targets;
      return {
        panel: { ...panel, holes: [...panel.holes, pitAt(point, r)], targets },
        piece: { kind: 'hole', index },
      };
    }
    case 'bomb':
      return {
        panel: { ...panel, bombs: [...panel.bombs, pitAt(point, r)] },
        piece: { kind: 'bomb', index: panel.bombs.length },
      };
    case 'barrier': {
      const half = NEW_BARRIER_LENGTH / 2;
      const barrier = barrierOf(point.x, point.y - half, point.y + half);
      return {
        panel: { ...panel, barriers: [...panel.barriers, barrier] },
        piece: { kind: 'barrier', index: panel.barriers.length },
      };
    }
    case 'mover': {
      const half = NEW_MOVER_TRAVEL / 2;
      const mover = moverOf(point.y, point.x - half, point.x + half, r);
      return {
        panel: { ...panel, movers: [...panel.movers, mover] },
        piece: { kind: 'mover', index: panel.movers.length },
      };
    }
  }
}

const replaced = <T>(list: readonly T[], index: number, item: T): T[] =>
  list.map((current, i) => (i === index ? item : current));

/**
 * Drags a piece grabbed at `grip` by `delta` from where it was when the drag started (`from`, the panel then): the
 * body moves the whole piece, an end of a barrier or of a track moves that end only.
 */
export function dragPiece(from: EditorPanel, hit: Hit, delta: Point): EditorPanel {
  const r = from.holeRadius;
  switch (hit.kind) {
    case 'hole':
    case 'bomb': {
      const list = hit.kind === 'hole' ? from.holes : from.bombs;
      const [x, y] = list[hit.index] ?? [0, 0];
      const moved = pitAt({ x: x + delta.x, y: y + delta.y }, r);
      return hit.kind === 'hole'
        ? { ...from, holes: replaced(from.holes, hit.index, moved) }
        : { ...from, bombs: replaced(from.bombs, hit.index, moved) };
    }
    case 'barrier': {
      const [x, bottom, top] = from.barriers[hit.index] ?? [0, 0, 0];
      let barrier: BarrierTuple;
      if (hit.grip === 'start') barrier = barrierOf(x, top, bottom + delta.y);
      else if (hit.grip === 'end') barrier = barrierOf(x, bottom, top + delta.y);
      else {
        const length = top - bottom;
        const low = clamp(bottom + delta.y, PANEL_LIMITS.bottomBand, PANEL_SPACE.height - length);
        barrier = barrierOf(x + delta.x, low, low + length);
      }
      return { ...from, barriers: replaced(from.barriers, hit.index, barrier) };
    }
    case 'mover': {
      const [y, left, right] = from.movers[hit.index] ?? [0, 0, 0];
      let mover: MoverTuple;
      if (hit.grip === 'start') mover = moverOf(y, right, left + delta.x, r);
      else if (hit.grip === 'end') mover = moverOf(y, left, right + delta.x, r);
      else {
        const travel = right - left;
        const range = pitRange(r);
        const low = clamp(left + delta.x, range.minX, range.maxX - travel);
        mover = moverOf(y + delta.y, low, low + travel, r);
      }
      return { ...from, movers: replaced(from.movers, hit.index, mover) };
    }
  }
}

/**
 * A barrier or a moving hole just placed and stretched while the button is held: from where it was pressed (`start`)
 * to where the pointer is (`end`). A barrier keeps the `x` it was placed at, a track its `y`.
 */
export function stretchPiece(
  from: EditorPanel,
  piece: PieceRef,
  start: Point,
  end: Point,
): EditorPanel {
  if (piece.kind === 'barrier') {
    const barrier = barrierOf(start.x, start.y, end.y);
    return { ...from, barriers: replaced(from.barriers, piece.index, barrier) };
  }
  if (piece.kind === 'mover') {
    const mover = moverOf(start.y, start.x, end.x, from.holeRadius);
    return { ...from, movers: replaced(from.movers, piece.index, mover) };
  }
  return from;
}

/** Removes a piece; removing a hole renumbers the targets after it. */
export function removePiece(panel: EditorPanel, piece: PieceRef): EditorPanel {
  const without = <T>(list: readonly T[]) => list.filter((_, i) => i !== piece.index);
  switch (piece.kind) {
    case 'hole':
      return {
        ...panel,
        holes: without(panel.holes),
        targets: panel.targets
          .filter((hole) => hole !== piece.index)
          .map((hole) => (hole > piece.index ? hole - 1 : hole)),
      };
    case 'bomb':
      return { ...panel, bombs: without(panel.bombs) };
    case 'barrier':
      return { ...panel, barriers: without(panel.barriers) };
    case 'mover':
      return { ...panel, movers: without(panel.movers) };
  }
}

/** A trap becomes the next target; a target becomes a trap, and the targets after it light up one place earlier. */
export function toggleTarget(panel: EditorPanel, hole: number): EditorPanel {
  if (panel.targets.includes(hole)) {
    return { ...panel, targets: panel.targets.filter((target) => target !== hole) };
  }
  if (panel.targets.length >= PANEL_LIMITS.maxTargets) return panel;
  return { ...panel, targets: [...panel.targets, hole] };
}

/** The same panel with another hole radius (bombs and moving holes share it). */
/** The same drawing under another name. */
export function withName(panel: EditorPanel, name: string): EditorPanel {
  return { ...panel, name };
}

/** Whether two drawings have the same pieces and hole size, whatever their names. */
export function sameDrawing(a: EditorPanel, b: EditorPanel): boolean {
  const drawing = (panel: EditorPanel) =>
    JSON.stringify([
      panel.holeRadius,
      panel.holes,
      panel.targets,
      panel.bombs,
      panel.barriers,
      panel.movers,
    ]);
  return drawing(a) === drawing(b);
}

export function withRadius(panel: EditorPanel, holeRadius: number): EditorPanel {
  return {
    ...panel,
    holeRadius: clamp(
      Math.round(holeRadius),
      PANEL_LIMITS.minHoleRadius,
      PANEL_LIMITS.maxHoleRadius,
    ),
  };
}

/**
 * The panel point under a pixel of the board, `(px, py)` from its top left corner, for a board of `width × height`
 * pixels that shows the whole scene letterboxed in the middle (as the canvas renderer draws it).
 */
export function boardToPanel(px: number, py: number, width: number, height: number): Point {
  const scale = Math.min(width / SCENE_SIZE.width, height / SCENE_SIZE.height) || 1;
  const offsetX = (width - SCENE_SIZE.width * scale) / 2;
  const offsetY = (height - SCENE_SIZE.height * scale) / 2;
  return {
    x: (px - offsetX) / scale - FRAME,
    y: PANEL_SPACE.height - ((py - offsetY) / scale - FRAME),
  };
}
