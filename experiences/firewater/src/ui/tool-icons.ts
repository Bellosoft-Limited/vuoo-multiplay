// The icons of the level editor (GDD §7, "Level editor"): each tool's piece drawn with the big screen's own art, in a
// small scene framed on it, so the creator sees an acid pool on Acid, a lever on Lever and Fire on Fire start; and a
// level's own levers, buttons, platforms and gates in their colours, for the lists that link them. The board draws
// each scene with its renderer. Pure: shapes only.
import {
  GRID_H,
  GRID_W,
  type Device,
  type DeviceKind,
  type Element,
  type Level,
  type Mover,
  type MoverKind,
} from '../contracts.js';
import { TILES, type Box, type Tile } from '../rules/level.js';
import { spawnTopLeft } from '../rules/state.js';
import { characterShape } from './art-characters.js';
import { group, line, PALETTE, polygon, type Shape } from './art-shapes.js';
import {
  backgroundShapes,
  deviceShapes,
  doorShapes,
  gemShapes,
  moverShapes,
  poolShapes,
  tileShapes,
} from './art-world.js';
import type { Tool } from './level-editor-model.js';
import type { Scene } from './scene.js';

/**
 * Where each icon's piece stands on its own board: near the middle, clear of the vignette's dark edge. The ground, when
 * the piece needs one, is the two rows under it.
 */
const X = 15;
const Y = 8;
const GROUND: readonly [number, number] = [X - 3, X + 5];

interface IconSpec {
  /** The tiles painted on the icon's board, `[x, y, tile]`; the ground comes on top of these when asked. */
  readonly cells?: readonly (readonly [number, number, Tile])[];
  readonly ground?: boolean;
  /** The part of the board the icon shows, in tiles; square. */
  readonly frame: Box;
  /** The piece, drawn over the tiles (pools last, as the big screen draws them). */
  readonly piece?: (level: Level) => Shape[];
}

/** A square frame of `size` tiles centred on (`cx`, `cy`). */
const frame = (cx: number, cy: number, size: number): Box => ({
  x: cx - size / 2,
  y: cy - size / 2,
  w: size,
  h: size,
});

const pool = (tile: Tile): IconSpec => ({
  cells: [
    [X, Y + 1, tile],
    [X + 1, Y + 1, tile],
  ],
  ground: true,
  frame: frame(X + 1, Y + 1.35, 2.2),
  piece: (level) => poolShapes(level, 0),
});

const spawn = (element: Element): IconSpec => ({
  ground: true,
  frame: frame(X + 0.5, Y + 0.4, 1.9),
  piece: () => {
    const [x, y] = spawnTopLeft([X, Y]);
    return [characterShape(element, { x, y, vx: 0, vy: 0, facing: 1 }, 0, false)];
  },
});

const door = (element: Element): IconSpec => ({
  ground: true,
  frame: frame(X + 0.5, Y - 0.05, 2.5),
  piece: (level) =>
    doorShapes(
      { ...level, doors: { ...level.doors, [element]: [X, Y] } },
      {
        fire: { open: true, collected: 0, openedAt: null },
        water: { open: true, collected: 0, openedAt: null },
      },
      0,
    ).filter((shape) => shape.tag?.startsWith(`door:${element}:`) === true),
});

const gem = (element: Element): IconSpec => ({
  frame: frame(X + 0.5, Y + 0.5, 1.3),
  piece: (level) => gemShapes({ ...level, gems: [{ element, at: [X, Y] }] }, [false], 0),
});

const DEVICE_FRAMES: Readonly<Record<DeviceKind, Box>> = {
  lever: frame(X + 0.5, Y + 0.6, 1.5),
  button: frame(X + 0.5, Y + 0.8, 1.3),
};

/**
 * The lever or button at `index` of `devices`, at rest. Its colour is its link colour, which follows its index, as on
 * the big screen.
 */
function device(kind: DeviceKind, devices: readonly Device[], index: number): IconSpec {
  return {
    ground: true,
    frame: DEVICE_FRAMES[kind],
    piece: (board) =>
      deviceShapes(
        {
          ...board,
          devices: devices.map((piece, i) =>
            i === index ? { ...piece, kind, at: [X, Y] } : piece,
          ),
        },
        [],
        0,
        { leverSwingStart: () => null },
      ).filter((shape) => shape.tag?.startsWith(`${kind}:${String(index)}:`) === true),
  };
}

/** Every platform's icon is 2 × 1 and every gate's 1 × 2, whatever their size in the level. */
const MOVER_SIZES: Readonly<Record<MoverKind, readonly [number, number]>> = {
  platform: [2, 1],
  gate: [1, 2],
};

/** A platform or gate, striped in the colours of the levers and buttons of `devices` it lists in `triggeredBy`. */
function mover(
  kind: MoverKind,
  devices: readonly Device[],
  triggeredBy: readonly string[],
): IconSpec {
  const [w, h] = MOVER_SIZES[kind];
  // A gate stands on the ground; a platform floats.
  const from: [number, number] = [X, kind === 'gate' ? Y + 1 - h : Y];
  return {
    ground: kind === 'gate',
    frame: frame(from[0] + w / 2, from[1] + h / 2 + (kind === 'gate' ? 0.2 : 0), 2.5),
    piece: (board) =>
      moverShapes(
        {
          ...board,
          devices: [...devices],
          movers: [
            {
              id: `${kind}-1`,
              kind,
              size: [w, h],
              from,
              to: from,
              speed: 2,
              triggeredBy: [...triggeredBy],
            },
          ],
        },
        [from],
        [],
      ),
  };
}

/** The select tool: a pointer. */
function pointer(): Shape[] {
  const [x, y] = [X + 0.62, Y + 0.45];
  return [
    polygon(
      [
        x,
        y,
        x,
        y + 1.05,
        x + 0.27,
        y + 0.8,
        x + 0.47,
        y + 1.22,
        x + 0.63,
        y + 1.14,
        x + 0.43,
        y + 0.73,
        x + 0.78,
        y + 0.73,
      ],
      {
        fill: '#ffffff',
        stroke: { color: PALETTE.letterbox, width: 0.07 },
        tag: 'icon:select',
      },
    ),
  ];
}

/** The remove tool: a cross. */
function cross(): Shape[] {
  const [cx, cy, r] = [X + 1, Y + 1, 0.48];
  const stroke = { color: '#ff4d3a', width: 0.24, cap: 'round' as const };
  return [
    group(
      0,
      0,
      [
        line([cx - r, cy - r, cx + r, cy + r], stroke),
        line([cx - r, cy + r, cx + r, cy - r], stroke),
      ],
      {
        tag: 'icon:remove',
      },
    ),
  ];
}

/** Enlarge: four corners pointing out; back to the form, the same corners pointing in. */
function corners(inward: boolean): Shape[] {
  const [cx, cy, reach, arm] = [X + 1, Y + 1, 0.62, 0.3];
  const stroke = { color: '#ffffff', width: 0.14, cap: 'round' as const };
  const lines = (
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const
  ).map(([sx, sy]) => {
    // Out: the corner of each bracket is outside, its arms run in. In: the corner is inside, its arms run out.
    const vx = cx + sx * (inward ? reach - arm : reach);
    const vy = cy + sy * (inward ? reach - arm : reach);
    const toward = inward ? 1 : -1;
    return line([vx + sx * arm * toward, vy, vx, vy, vx, vy + sy * arm * toward], stroke);
  });
  return [group(0, 0, lines, { tag: inward ? 'icon:shrink' : 'icon:expand' })];
}

const SPECS: Readonly<Record<Tool, IconSpec>> = {
  wall: {
    cells: [
      [X, Y, TILES.solid],
      [X + 1, Y, TILES.solid],
    ],
    ground: true,
    frame: frame(X + 1, Y + 0.95, 2.2),
  },
  oneWay: {
    cells: [
      [X, Y, TILES.oneWay],
      [X + 1, Y, TILES.oneWay],
    ],
    frame: frame(X + 1, Y + 0.31, 2.2),
  },
  lava: pool(TILES.lava),
  water: pool(TILES.water),
  acid: pool(TILES.acid),
  fireSpawn: spawn('fire'),
  waterSpawn: spawn('water'),
  fireDoor: door('fire'),
  waterDoor: door('water'),
  fireGem: gem('fire'),
  waterGem: gem('water'),
  lever: device('lever', [{ id: 'lever-1', kind: 'lever', at: [X, Y] }], 0),
  button: device('button', [{ id: 'button-1', kind: 'button', at: [X, Y] }], 0),
  platform: mover('platform', [], []),
  gate: mover('gate', [], []),
  select: { frame: frame(X + 1, Y + 1, 2.2), piece: pointer },
  remove: { frame: frame(X + 1, Y + 1, 2.2), piece: cross },
};

/** The icon's board: empty but for its tiles; the starts and doors far off, out of every frame. */
function boardOf(spec: IconSpec): Level {
  const rows = Array.from({ length: GRID_H }, () =>
    Array.from({ length: GRID_W }, (): string => TILES.empty),
  );
  for (const [x, y, tile] of spec.cells ?? []) {
    const row = rows[y];
    if (row) row[x] = tile;
  }
  if (spec.ground) {
    for (const y of [Y + 1, Y + 2]) {
      for (let x = GROUND[0]; x < GROUND[1]; x += 1) {
        const row = rows[y];
        if (row?.[x] === TILES.empty) row[x] = TILES.solid;
      }
    }
  }
  return {
    id: 'tool-icon',
    tiles: rows.map((row) => row.join('')),
    spawns: { fire: [1, 1], water: [3, 1] },
    doors: { fire: [27, 2], water: [29, 2] },
    gems: [],
    devices: [],
    movers: [],
  };
}

/** Keeps the background bricks inside the frame (the background covers the whole board). */
function inFrame(shape: Shape, box: Box): boolean {
  if (shape.kind !== 'rect') return true;
  return (
    shape.x < box.x + box.w &&
    shape.x + shape.w > box.x &&
    shape.y < box.y + box.h &&
    shape.y + shape.h > box.y
  );
}

/** A square scene of a piece on the big screen's background. */
function sceneOf(spec: IconSpec, tag: string): Scene {
  const level = boardOf(spec);
  const { frame: box } = spec;
  const shapes = [
    ...backgroundShapes(level).filter((shape) => inFrame(shape, box)),
    ...tileShapes(level),
    ...(spec.piece?.(level) ?? []),
  ];
  return {
    width: box.w,
    height: box.h,
    background: PALETTE.letterbox,
    layers: [
      {
        name: 'tiles',
        shapes: [group(-box.x, -box.y, shapes, { tag })],
        static: true,
      },
    ],
  };
}

/** The icon of a tool. */
export function toolIconScene(tool: Tool): Scene {
  return sceneOf(SPECS[tool], `tool-icon:${tool}`);
}

/** The icon of the button that gives the board the whole window, or (`expanded`) gives it back to the form. */
export function expandIconScene(expanded: boolean): Scene {
  const name = expanded ? 'shrink' : 'expand';
  return sceneOf(
    { frame: frame(X + 1, Y + 1, 2.2), piece: () => corners(expanded) },
    `tool-icon:${name}`,
  );
}

/** The buttons of the Edit group that act on the levels rather than the board. */
export type LevelAction = 'export' | 'save' | 'forget';

/** Export: an arrow down into a tray. Save: a floppy disk. Delete from the browser: a red bin. */
function actionShapes(action: LevelAction): Shape[] {
  const [cx, cy] = [X + 1, Y + 1];
  const white = { color: '#ffffff', width: 0.12, cap: 'round' as const };
  const red = { ...white, color: '#ff4d3a' };
  const lines: Shape[] =
    action === 'export'
      ? [
          line([cx, cy - 0.6, cx, cy + 0.2], white),
          line([cx - 0.3, cy - 0.1, cx, cy + 0.2, cx + 0.3, cy - 0.1], white),
          line(
            [cx - 0.6, cy + 0.15, cx - 0.6, cy + 0.55, cx + 0.6, cy + 0.55, cx + 0.6, cy + 0.15],
            white,
          ),
        ]
      : action === 'save'
        ? [
            line(
              [
                cx - 0.55,
                cy - 0.55,
                cx + 0.35,
                cy - 0.55,
                cx + 0.55,
                cy - 0.35,
                cx + 0.55,
                cy + 0.55,
                cx - 0.55,
                cy + 0.55,
                cx - 0.55,
                cy - 0.55,
              ],
              white,
            ),
            line(
              [cx - 0.3, cy - 0.55, cx - 0.3, cy - 0.2, cx + 0.25, cy - 0.2, cx + 0.25, cy - 0.55],
              white,
            ),
            line(
              [cx - 0.3, cy + 0.55, cx - 0.3, cy + 0.15, cx + 0.3, cy + 0.15, cx + 0.3, cy + 0.55],
              white,
            ),
          ]
        : [
            line([cx - 0.6, cy - 0.4, cx + 0.6, cy - 0.4], red),
            line(
              [cx - 0.2, cy - 0.4, cx - 0.2, cy - 0.6, cx + 0.2, cy - 0.6, cx + 0.2, cy - 0.4],
              red,
            ),
            line(
              [
                cx - 0.45,
                cy - 0.25,
                cx - 0.35,
                cy + 0.6,
                cx + 0.35,
                cy + 0.6,
                cx + 0.45,
                cy - 0.25,
              ],
              red,
            ),
            line([cx - 0.12, cy - 0.1, cx - 0.1, cy + 0.4], red),
            line([cx + 0.12, cy - 0.1, cx + 0.1, cy + 0.4], red),
          ];
  return [group(0, 0, lines, { tag: `icon:${action}` })];
}

/** The icon of a level action of the Edit group (`LevelAction`). */
export function levelActionIconScene(action: LevelAction): Scene {
  return sceneOf(
    { frame: frame(X + 1, Y + 1, 2.2), piece: () => actionShapes(action) },
    `tool-icon:${action}`,
  );
}

/** The icon of the lever or button at `index` of `level`, in its colour. */
export function deviceIconScene(level: Pick<Level, 'devices'>, index: number): Scene {
  const piece = level.devices[index];
  if (!piece) throw new RangeError(`no device ${String(index)}`);
  return sceneOf(device(piece.kind, level.devices, index), `device-icon:${String(index)}`);
}

/** The icon of the platform or gate at `index` of `level`, striped in the colours of what moves it. */
export function moverIconScene(level: Pick<Level, 'devices' | 'movers'>, index: number): Scene {
  const piece: Mover | undefined = level.movers[index];
  if (!piece) throw new RangeError(`no mover ${String(index)}`);
  return sceneOf(
    mover(piece.kind, level.devices, piece.triggeredBy),
    `mover-icon:${String(index)}`,
  );
}
