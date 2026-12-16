// The level drawn in shapes (GDD §5, §7): the stone background and tiles (static, cached by the renderer), pools sunk
// half a tile, levers and hold buttons, movers with arrows for the way they travel, gems and doors. All art is drawn here in code; Fire
// and Water differ by shape as well as colour (angular Fire gems, round Water gems; lava bubbles, water waves, acid
// bubbling green). Pure: positions come from the level and the view state, motion from `timeMs`.
import { ELEMENTS, GRID_H, GRID_W, type Element, type Pool } from '../contracts.js';
import {
  gemTotals,
  isPoolTile,
  moverSent,
  poolAt,
  tileAt,
  TILES,
  type Level,
  type Tile,
} from '../rules/level.js';
import {
  circle,
  clamp,
  easeOut,
  ellipse,
  fract,
  group,
  hashInts,
  hashString,
  lerp,
  line,
  linear,
  PALETTE,
  path,
  polygon,
  radial,
  rect,
  seededRandom,
  sparkle,
  unit,
  withAlpha,
  type Shape,
} from './art-shapes.js';

function pick<T>(list: readonly [T, ...T[]], value: number): T {
  return list[Math.floor(value * list.length) % list.length] ?? list[0];
}

/**
 * A frame of wall around the level: `top` rows above it and `side` columns at its left and right. The big screen draws
 * one, so its HUD sits on two rows of stone; the editor draws none.
 */
export interface Frame {
  readonly top: number;
  readonly side: number;
}

export const NO_FRAME: Frame = { top: 0, side: 0 };

/** The space a level takes with its frame, in tiles: the level's cell (x, y) is at (x + side, y + top). */
export function framedSize(frame: Frame): { readonly width: number; readonly height: number } {
  return { width: GRID_W + frame.side * 2, height: GRID_H + frame.top };
}

/** The cells the static art covers: the level inside its frame, the frame all solid, in the frame's space. */
interface Grid {
  readonly w: number;
  readonly h: number;
  readonly tile: (x: number, y: number) => Tile | undefined;
}

function gridOf(level: Level, frame: Frame): Grid {
  const { width: w, height: h } = framedSize(frame);
  return {
    w,
    h,
    tile: (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return undefined;
      const inLevel = x >= frame.side && x < frame.side + GRID_W && y >= frame.top;
      return inLevel ? tileAt(level, x - frame.side, y - frame.top) : TILES.solid;
    },
  };
}

const isSolid = (grid: Grid, x: number, y: number): boolean =>
  x < 0 || y < 0 || x >= grid.w || y >= grid.h || grid.tile(x, y) === TILES.solid;

/** Solid or a pool (a pool is floor sunk half a tile): what hides the faces of a neighbouring block. */
const isFloor = (grid: Grid, x: number, y: number): boolean =>
  isSolid(grid, x, y) || isPoolTile(grid.tile(x, y));

/** Runs `[x0, x1)` of consecutive cells in row `y` that satisfy `test`. */
function runs(
  width: number,
  y: number,
  test: (x: number, y: number) => boolean,
): [number, number][] {
  const out: [number, number][] = [];
  let x = 0;
  while (x < width) {
    if (!test(x, y)) {
      x += 1;
      continue;
    }
    let end = x + 1;
    while (end < width && test(end, y)) end += 1;
    out.push([x, end]);
    x = end;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Static: background and tiles.

/** Dark navy stone with faint staggered bricks; bricks hidden behind solid tiles are skipped. */
export function backgroundShapes(level: Level, frame: Frame = NO_FRAME): Shape[] {
  const grid = gridOf(level, frame);
  const random = seededRandom(hashString(level.id));
  const shapes: Shape[] = [
    rect(0, 0, grid.w, grid.h, {
      fill: linear(0, 0, 0, grid.h, [
        [0, PALETTE.sky[0]],
        [1, PALETTE.sky[1]],
      ]),
      tag: 'sky',
    }),
  ];
  for (let row = 0; row < grid.h * 2; row += 1) {
    const y = row / 2;
    const cellY = Math.floor(y);
    for (let x = row % 2 === 0 ? 0 : -0.5; x < grid.w; x += 1) {
      const shade = random();
      const crack = random();
      if (isSolid(grid, Math.floor(x), cellY) && isSolid(grid, Math.floor(x + 0.96), cellY)) {
        continue;
      }
      shapes.push(
        rect(x + 0.04, y + 0.04, 0.92, 0.42, { r: 0.07, fill: pick(PALETTE.bricks, shade) }),
      );
      if (crack < 0.08) {
        shapes.push(
          line([x + 0.3, y + 0.1, x + 0.38, y + 0.24, x + 0.33, y + 0.38], {
            color: PALETTE.mortar,
            width: 0.025,
          }),
        );
      }
    }
  }
  return shapes;
}

/** Stone blocks with a soft lit top edge, one-way ledges, pool beds and a vignette; the frame is wall. */
export function tileShapes(level: Level, frame: Frame = NO_FRAME): Shape[] {
  const grid = gridOf(level, frame);
  const random = seededRandom(hashString(level.id) ^ 0x9e3779b9);
  const solid = (x: number, y: number) => isSolid(grid, x, y);
  const floor = (x: number, y: number) => isFloor(grid, x, y);
  const inGrid = (x: number, y: number) => x >= 0 && y >= 0 && x < grid.w && y < grid.h;
  const row = (y: number, test: (x: number, y: number) => boolean) => runs(grid.w, y, test);
  const shapes: Shape[] = [];

  for (let y = 0; y < grid.h; y += 1) {
    // Mortar under each run of blocks, slightly taller so rows never show a seam.
    for (const [x0, x1] of row(y, (x) => grid.tile(x, y) === TILES.solid)) {
      shapes.push(rect(x0, y - 0.01, x1 - x0, 1.02, { fill: PALETTE.stoneMortar, tag: 'solid' }));
    }
    // Blocks two tiles long, staggered row by row like masonry (one tile long at the end of a run).
    for (const [x0, x1] of row(y, (x) => grid.tile(x, y) === TILES.solid)) {
      let x = x0;
      while (x < x1) {
        const end = Math.min(x1, (x + y) % 2 === 0 ? x + 2 : x + 1);
        let buried = true;
        for (let cell = x; cell < end; cell += 1) {
          buried &&=
            floor(cell, y - 1) && floor(cell, y + 1) && floor(cell - 1, y) && floor(cell + 1, y);
        }
        const shade = random();
        shapes.push(
          rect(x + 0.05, y + 0.05, end - x - 0.1, 0.9, {
            r: 0.1,
            fill: buried ? pick(PALETTE.stoneDeep, shade) : pick(PALETTE.stone, shade),
          }),
        );
        x = end;
      }
    }
    for (let x = 0; x < grid.w; x += 1) {
      const tile = grid.tile(x, y);
      const shade = random();
      if (tile === TILES.solid) {
        if (!floor(x - 1, y)) {
          shapes.push(rect(x, y, 0.07, 1, { fill: 'rgba(255,255,255,0.07)' }));
        }
        if (!floor(x + 1, y)) shapes.push(rect(x + 0.93, y, 0.07, 1, { fill: 'rgba(0,0,0,0.22)' }));
      } else if (isPoolTile(tile)) {
        // The bed of a pool: floor sunk half a tile.
        shapes.push(
          rect(x, y + 0.5, 1, 0.51, { fill: PALETTE.stoneMortar, tag: 'pool-bed' }),
          rect(x + 0.03, y + 0.56, 0.94, 0.4, { r: 0.08, fill: pick(PALETTE.stone, shade) }),
        );
      }
    }
    // A soft, lighter top edge where a block faces open air.
    for (const [x0, x1] of row(y, (x) => solid(x, y) && inGrid(x, y) && !floor(x, y - 1))) {
      shapes.push(
        rect(x0, y, x1 - x0, 0.2, {
          r: 0.07,
          fill: linear(0, y, 0, y + 0.2, [
            [0, PALETTE.stoneTopLight],
            [0.35, PALETTE.stoneTop],
            [1, PALETTE.stone[0]],
          ]),
        }),
      );
    }
    // Underside shade and the shadow the block casts on the wall behind.
    for (const [x0, x1] of row(y, (x) => solid(x, y) && inGrid(x, y) && !floor(x, y + 1))) {
      shapes.push(
        rect(x0, y + 0.86, x1 - x0, 0.14, { fill: PALETTE.stoneBottom }),
        rect(x0, y + 1, x1 - x0, 0.35, {
          fill: linear(0, y + 1, 0, y + 1.35, [
            [0, 'rgba(0,0,0,0.32)'],
            [1, 'rgba(0,0,0,0)'],
          ]),
        }),
      );
    }
    // One-way ledges: a thin slab on brackets (characters jump up through it).
    for (const [x0, x1] of row(y, (x) => grid.tile(x, y) === TILES.oneWay)) {
      const w = x1 - x0;
      shapes.push(
        polygon([x0 + 0.1, y + 0.28, x0 + 0.45, y + 0.28, x0 + 0.1, y + 0.62], {
          fill: PALETTE.ledgeBottom,
        }),
        polygon([x1 - 0.1, y + 0.28, x1 - 0.45, y + 0.28, x1 - 0.1, y + 0.62], {
          fill: PALETTE.ledgeBottom,
        }),
        rect(x0 + 0.02, y, w - 0.04, 0.3, { r: 0.1, fill: PALETTE.ledge, tag: 'one-way' }),
        rect(x0 + 0.02, y, w - 0.04, 0.09, { r: 0.05, fill: PALETTE.ledgeTop }),
        rect(x0 + 0.08, y + 0.24, w - 0.16, 0.06, { fill: PALETTE.ledgeBottom }),
      );
      for (let x = x0 + 1; x < x1; x += 1) {
        shapes.push(rect(x - 0.015, y + 0.1, 0.03, 0.14, { fill: PALETTE.ledgeBottom }));
      }
    }
  }
  shapes.push(
    rect(0, 0, grid.w, grid.h, {
      fill: radial(grid.w / 2, grid.h / 2, (19 * grid.w) / GRID_W, [
        [0, 'rgba(0,0,0,0)'],
        [0.62, 'rgba(0,0,0,0)'],
        [1, 'rgba(2,4,14,0.5)'],
      ]),
    }),
  );
  return shapes;
}

// ---------------------------------------------------------------------------------------------------------------
// Pools: drawn in front of the characters, so one standing in its own liquid stands in it.

/** Liquid surface: half a tile of floor is sunk, and the liquid fills it up to about this far below the floor. */
const SURFACE = 0.22;
const POOL_BOTTOM = 0.54;

function wave(pool: Pool, x: number, s: number): number {
  switch (pool) {
    case 'lava':
      return 0.035 * Math.sin(x * 2.1 + s * 1.4) + 0.018 * Math.sin(x * 5.3 - s * 2.2);
    case 'water':
      return 0.045 * Math.sin(x * 3.1 - s * 3.4) + 0.015 * Math.sin(x * 7.3 + s * 4.6);
    case 'acid':
      return (
        0.025 * Math.sin(x * 4.2 + s * 2.6) - 0.03 * Math.max(0, Math.sin(x * 9.5 + s * 5.2)) ** 3
      );
  }
}

function poolRun(pool: Pool, x0: number, x1: number, y: number, s: number): Shape {
  const colors = PALETTE.pool[pool];
  const top = y + SURFACE;
  const bottom = y + POOL_BOTTOM;
  const len = x1 - x0;
  const surface: number[] = [];
  const steps = Math.max(2, Math.round(len * 8));
  for (let i = 0; i <= steps; i += 1) {
    const x = x0 + (len * i) / steps;
    surface.push(x, top + wave(pool, x, s));
  }
  const children: Shape[] = [
    // Light the liquid casts on the wall and on whoever stands in it.
    group(
      x0 + len / 2,
      top,
      [
        circle(0, 0, 1, {
          fill: radial(0, 0, 1, [
            [0, colors.light],
            [1, 'rgba(0,0,0,0)'],
          ]),
        }),
      ],
      { sx: len / 2 + 0.8, sy: 1.3 },
    ),
    polygon([x0, bottom, ...surface, x1, bottom], {
      fill: linear(0, top - 0.05, 0, bottom, [
        [0, colors.top],
        [0.4, colors.mid],
        [1, colors.deep],
      ]),
      glow: { color: colors.glow, blur: 0.45 },
    }),
    line(surface, { color: colors.surface, width: 0.05, cap: 'round' }),
  ];

  for (let x = x0; x < x1; x += 1) {
    const h = hashInts(x, y, pool.length);
    if (pool === 'lava') {
      // Bubbles rise through the lava and pop at the surface; dark crust drifts on top.
      for (let k = 0; k < 2; k += 1) {
        const hk = hashInts(h, k);
        const period = 1.5 + unit(hashInts(hk, 1)) * 1.1;
        const p = fract(s / period + unit(hk));
        const bx = x + 0.15 + 0.7 * unit(hashInts(hk, 2));
        const by = bottom - 0.05 - p * (bottom - top - 0.07);
        const r = 0.025 + 0.045 * p;
        children.push(circle(bx, by, r, { fill: withAlpha(colors.bubble, 0.85) }));
        if (p > 0.8) {
          const pop = (p - 0.8) / 0.2;
          children.push(
            circle(bx, top + wave(pool, bx, s) - 0.05, r * (1 + pop), {
              stroke: { color: withAlpha(colors.bubble, 1 - pop), width: 0.02 },
            }),
          );
        }
      }
      if ((x - x0) % 2 === 0) {
        const cx = x0 + 0.2 + fract(unit(h) + s * 0.04) * Math.max(len - 0.4, 0.01);
        children.push(ellipse(cx, top + 0.13, 0.15, 0.03, { fill: colors.crust }));
      }
    } else if (pool === 'water') {
      // Waves: short light ripples drift along under the surface; glints sparkle on it.
      const cx = x0 + 0.18 + fract(unit(h) + s * 0.12) * Math.max(len - 0.36, 0.01);
      const cy = top + 0.13 + 0.1 * unit(hashInts(h, 1));
      children.push(
        path(
          [
            ['M', cx - 0.15, cy],
            ['Q', cx, cy - 0.05, cx + 0.15, cy],
          ],
          { stroke: { color: 'rgba(255,255,255,0.45)', width: 0.03, cap: 'round' } },
        ),
      );
      const glint = Math.max(0, Math.sin(s * 2.4 + unit(h) * 6.28));
      if (glint > 0.6) {
        const gx = x + 0.5;
        children.push(
          sparkle(gx, top + wave(pool, gx, s) - 0.02, 0.09 * (glint - 0.6) * 2.5, {
            fill: 'rgba(255,255,255,0.9)',
          }),
        );
      }
    } else {
      // Acid bubbles over: blobs rise from the surface and pop; darker ones churn inside.
      for (let k = 0; k < 2; k += 1) {
        const hk = hashInts(h, k);
        const p = fract(s / (0.8 + 0.5 * unit(hashInts(hk, 1))) + unit(hk));
        const bx = x + 0.2 + 0.6 * unit(hashInts(hk, 2));
        const r = 0.035 + 0.035 * unit(hashInts(hk, 3));
        children.push(
          circle(bx, top - p * 0.34, r * (1 - p * 0.3), {
            fill: withAlpha(colors.bubble, 0.85 * (1 - p)),
            stroke: { color: withAlpha(colors.surface, 0.7 * (1 - p)), width: 0.015 },
          }),
        );
      }
      children.push(
        circle(x + 0.3 + 0.4 * unit(hashInts(h, 9)), top + 0.17, 0.04, {
          fill: colors.crust,
        }),
      );
    }
  }
  return group(0, 0, children, { tag: `pool:${pool}:${x0}-${x1}:${y}` });
}

export function poolShapes(level: Level, timeMs: number): Shape[] {
  const s = timeMs / 1000;
  const shapes: Shape[] = [];
  for (let y = 0; y < GRID_H; y += 1) {
    let x = 0;
    while (x < GRID_W) {
      const pool = poolAt(level, x, y);
      if (!pool) {
        x += 1;
        continue;
      }
      let end = x + 1;
      while (end < GRID_W && poolAt(level, end, y) === pool) end += 1;
      shapes.push(poolRun(pool, x, end, y, s));
      x = end;
    }
  }
  return shapes;
}

// ---------------------------------------------------------------------------------------------------------------
// Devices and movers. Each device has a link colour; the movers it drives are striped in it and carry a light of it
// that shows the device on. Every mover, platform or gate, is drawn the same.

export const linkColor = (deviceIndex: number): string =>
  PALETTE.links[deviceIndex % PALETTE.links.length] ?? PALETTE.links[0];

/** How long a lever takes to swing after a toggle. */
const LEVER_SWING_MS = 160;
/** How far a lever leans either way: its scaled ball stays within its tile's width, clear of a gate beside it. */
const LEVER_ANGLE = 0.45;
/**
 * Levers and buttons are drawn this much larger than their tile, whole, from the middle of its floor: big enough for
 * their colour to read at a glance. A lever rises a little above its tile.
 */
const DEVICE_SCALE = 1.3;

/** A device drawn in its tile's space (0 to 1 across and down), scaled by `DEVICE_SCALE` from the tile's floor. */
function deviceGroup(x: number, y: number, children: Shape[], tag: string): Shape {
  return group(x + 0.5, y + 1, [group(-0.5, -1, children)], { scale: DEVICE_SCALE, tag });
}

/** A lever's stick turns about this point of its tile, and its ball sits this far from it. */
const LEVER_PIVOT_Y = 0.84;
const LEVER_REACH = 0.63;

/** Where the ball of the lever in cell (x, y) rests, on or off: the click effect bursts there. */
export function leverBall(x: number, y: number, on: boolean): readonly [number, number] {
  const angle = on ? LEVER_ANGLE : -LEVER_ANGLE;
  return [
    x + 0.5 + Math.sin(angle) * LEVER_REACH * DEVICE_SCALE,
    y + 1 - (1 - LEVER_PIVOT_Y + Math.cos(angle) * LEVER_REACH) * DEVICE_SCALE,
  ];
}

export interface DeviceMotion {
  /** Local time the lever started swinging to its current position; `null` when it is at rest. */
  readonly leverSwingStart: (deviceIndex: number) => number | null;
}

export function deviceShapes(
  level: Level,
  active: readonly boolean[],
  timeMs: number,
  motion: DeviceMotion,
): Shape[] {
  const shapes: Shape[] = [];
  level.devices.forEach((device, index) => {
    const [x, y] = device.at;
    const on = active[index] ?? false;
    const color = linkColor(index);
    if (device.kind === 'lever') {
      const target = on ? LEVER_ANGLE : -LEVER_ANGLE;
      const start = motion.leverSwingStart(index);
      const swing = start === null ? 1 : easeOut((timeMs - start) / LEVER_SWING_MS);
      const angle = lerp(-target, target, clamp(swing, 0, 1));
      shapes.push(
        deviceGroup(
          x,
          y,
          [
            group(
              0.5,
              LEVER_PIVOT_Y,
              [
                rect(-0.035, -0.6, 0.07, 0.6, { r: 0.03, fill: PALETTE.metalLight }),
                circle(0, -LEVER_REACH, 0.11, {
                  fill: color,
                  stroke: { color: 'rgba(0,0,0,0.3)', width: 0.02 },
                }),
                circle(-0.035, -0.67, 0.035, { fill: 'rgba(255,255,255,0.75)' }),
              ],
              { angle },
            ),
            rect(0.18, 0.78, 0.64, 0.22, { r: 0.08, fill: PALETTE.metal }),
            rect(0.21, 0.78, 0.58, 0.05, { r: 0.03, fill: PALETTE.metalLight }),
            circle(0.5, 0.82, 0.08, { fill: PALETTE.metalDark }),
            circle(0.5, 0.93, 0.04, {
              fill: on ? color : '#262b42',
              ...(on ? { glow: { color, blur: 0.25 } } : {}),
            }),
          ],
          `lever:${index}:${on ? 'on' : 'off'}`,
        ),
      );
    } else {
      shapes.push(
        deviceGroup(
          x,
          y,
          [
            on
              ? rect(0.24, 0.8, 0.52, 0.08, {
                  r: 0.04,
                  fill: color,
                  glow: { color, blur: 0.35 },
                })
              : rect(0.24, 0.69, 0.52, 0.19, { r: 0.07, fill: color }),
            on
              ? rect(0.28, 0.8, 0.44, 0.03, { r: 0.02, fill: 'rgba(255,255,255,0.5)' })
              : rect(0.28, 0.71, 0.44, 0.05, { r: 0.025, fill: 'rgba(255,255,255,0.45)' }),
            rect(0.12, 0.86, 0.76, 0.14, { r: 0.05, fill: PALETTE.metal }),
            rect(0.14, 0.86, 0.72, 0.04, { r: 0.02, fill: PALETTE.metalLight }),
          ],
          `button:${index}:${on ? 'pressed' : 'up'}`,
        ),
      );
    }
  });
  return shapes;
}

type ArrowName = 'up' | 'down' | 'left' | 'right';
const ARROW_DIRECTIONS: Readonly<Record<ArrowName, readonly [number, number]>> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

const OPPOSITE: Readonly<Record<ArrowName, ArrowName>> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};

/** A small triangle on a mover pointing one way it travels; lit while the mover is going that way. */
function moverArrow(x: number, y: number, name: ArrowName, lit: boolean, tag: string): Shape {
  const [dx, dy] = ARROW_DIRECTIONS[name];
  const ahead = 0.15;
  const behind = 0.1;
  const half = 0.15;
  return polygon(
    [
      x + dx * ahead,
      y + dy * ahead,
      x - dx * behind - dy * half,
      y - dy * behind + dx * half,
      x - dx * behind + dy * half,
      y - dy * behind - dx * half,
    ],
    {
      fill: lit ? '#ffffff' : 'rgba(255,255,255,0.35)',
      stroke: { color: 'rgba(10,12,28,0.85)', width: 0.04 },
      ...(lit ? { glow: { color: 'rgba(255,255,255,0.9)', blur: 0.25 } } : {}),
      tag,
    },
  );
}

/** Narrow stripes, still wide enough for their colours to read at a glance: one every three quarters of a tile. */
const STRIPE_PERIOD = 0.75;

/**
 * Diagonal stripes across a `w` × `h` box, centred on it, taking `colors` in turn; narrower when the box has more
 * colours than wide stripes, so every colour shows.
 */
function hazardStripes(w: number, h: number, colors: readonly string[]): Shape[] {
  const period = Math.min(STRIPE_PERIOD, (w + h) / colors.length);
  const band = period / 2;
  // A stripe runs from (k, h) up to (k + h, 0), `band` wide; the middle one crosses the centre of the box.
  const middle = w / 2 - h / 2 - band / 2;
  const first = middle - Math.floor((middle + h + band) / period) * period;
  const stripes: Shape[] = [];
  let index = 0;
  for (let k = first; k < w; k += period) {
    const fill = colors[index % colors.length] ?? PALETTE.metalLight;
    stripes.push(polygon([k, h, k + h, 0, k + h + band, 0, k + band, h], { fill }));
    index += 1;
  }
  return stripes;
}

interface MoverArrow {
  x: number;
  y: number;
  name: ArrowName;
  lit: boolean;
}

/** A dark plate on a mover with one arrow, or a pair of opposite ones, on it. */
interface MoverSign {
  plate: { x: number; y: number; w: number; h: number };
  arrows: MoverArrow[];
}

/** Keeps the lights and the arrows readable over the stripes. */
const SIGN_PLATE = 'rgba(12,15,32,0.8)';

/**
 * The signs a mover carries, in box coordinates, with an arrow for each way it travels along its line from `from` to
 * `to`. A box longer than tall carries them at its ends, either side of its lights; a taller one below its lights. The
 * arrow of the way it is going is lit: toward `to` while its devices send it there (`moverSent`), back toward `from`
 * otherwise. A mover that is still lights none.
 */
function moverSigns(
  mover: Level['movers'][number],
  [mx, my]: readonly [number, number],
  triggered: boolean,
): MoverSign[] {
  const [w, h] = mover.size;
  const [fx, fy] = mover.from;
  const [tx, ty] = mover.to;
  if (fx === tx && fy === ty) return [];
  const vertical = fx === tx;
  const toward: ArrowName = vertical ? (ty > fy ? 'down' : 'up') : tx > fx ? 'right' : 'left';
  const [gx, gy] = triggered ? [tx, ty] : [fx, fy];
  const moving = Math.abs(mx - gx) > 0.01 || Math.abs(my - gy) > 0.01;
  const going = moving ? (triggered ? toward : OPPOSITE[toward]) : null;
  const arrow = (x: number, y: number, name: ArrowName): MoverArrow => ({
    x,
    y,
    name,
    lit: name === going,
  });
  /** ▲ over ▼, or ◀ beside ▶, centred on (x, y). */
  const pair = (x: number, y: number): MoverSign =>
    vertical
      ? {
          plate: { x: x - 0.21, y: y - 0.4, w: 0.42, h: 0.8 },
          arrows: [arrow(x, y - 0.19, 'up'), arrow(x, y + 0.19, 'down')],
        }
      : {
          plate: { x: x - 0.42, y: y - 0.21, w: 0.84, h: 0.42 },
          arrows: [arrow(x - 0.21, y, 'left'), arrow(x + 0.21, y, 'right')],
        };
  const single = (x: number, y: number, name: ArrowName): MoverSign => ({
    plate: { x: x - 0.21, y: y - 0.21, w: 0.42, h: 0.42 },
    arrows: [arrow(x, y, name)],
  });
  // Below the lights, which sit near the top.
  if (h > w) return [pair(w / 2, (0.34 + h) / 2)];
  const [left, right] = [0.3, w - 0.3];
  if (vertical) return [pair(left, h / 2), pair(right, h / 2)];
  return [single(left, h / 2, 'left'), single(right, h / 2, 'right')];
}

export function moverShapes(
  level: Level,
  positions: readonly (readonly [number, number])[],
  active: readonly boolean[],
): Shape[] {
  const deviceIndex = new Map(level.devices.map((device, index) => [device.id, index]));
  const boxes: Shape[] = [];
  level.movers.forEach((mover, index) => {
    const [w, h] = mover.size;
    const [mx, my] = positions[index] ?? mover.from;
    const links = mover.triggeredBy
      .map((id) => deviceIndex.get(id))
      .filter((value): value is number => value !== undefined);
    // A light per device shows which one is on; a tall box carries them near the top, where they stay in view as it
    // slides into its pocket.
    const lightY = h > w ? 0.17 : h / 2;
    const spacing = 0.24;
    const plateW = links.length * spacing + 0.08;
    const lights: Shape[] =
      links.length === 0
        ? []
        : [
            rect(w / 2 - plateW / 2, lightY - 0.14, plateW, 0.28, { r: 0.14, fill: SIGN_PLATE }),
            ...links.map((device, k) => {
              const on = active[device] ?? false;
              const color = linkColor(device);
              const cx = w / 2 + (k - (links.length - 1) / 2) * spacing;
              return circle(cx, lightY, 0.09, {
                fill: on ? color : withAlpha(color, 0.3),
                stroke: { color: on ? '#ffffff' : 'rgba(255,255,255,0.25)', width: 0.02 },
                ...(on ? { glow: { color, blur: 0.3 } } : {}),
              });
            }),
          ];
    const signs = moverSigns(mover, [mx, my], moverSent(level, mover, active)).flatMap(
      ({ plate, arrows }) => [
        rect(plate.x, plate.y, plate.w, plate.h, { r: 0.14, fill: SIGN_PLATE }),
        ...arrows.map(({ x, y, name, lit }) =>
          moverArrow(
            x,
            y,
            name,
            lit,
            `mover-arrow:${String(index)}:${name}:${lit ? 'lit' : 'dim'}`,
          ),
        ),
      ],
    );
    // Platforms and gates look alike: a steel block striped in the colours of the levers and buttons that drive it.
    const clip = { x: 0, y: 0, w, h, r: 0.12 };
    const body: Shape[] = [
      rect(0, 0, w, h, { fill: PALETTE.mover }),
      ...hazardStripes(w, h, links.length > 0 ? links.map(linkColor) : [PALETTE.metalLight]),
      rect(0, 0, w, 0.1, { fill: PALETTE.moverTop }),
      rect(0, h - 0.1, w, 0.1, { fill: PALETTE.moverBottom }),
    ];
    boxes.push(
      group(
        mx,
        my,
        [
          rect(0.05, 0.1, w, h, { r: clip.r, fill: 'rgba(0,0,0,0.3)' }),
          group(0, 0, body, { clip }),
          rect(0, 0, w, h, { r: clip.r, stroke: { color: 'rgba(0,0,0,0.3)', width: 0.03 } }),
          ...lights,
          ...signs,
        ],
        { tag: `mover:${index}:${mover.kind}` },
      ),
    );
  });
  return boxes;
}

// ---------------------------------------------------------------------------------------------------------------
// Gems: angular for Fire, round for Water.

/** One gem centred on (0, 0), about 0.5 tiles across, scaled by `size`. */
export function gemFigure(element: Element, size = 1, timeMs = 0): Shape[] {
  const colors = PALETTE[element];
  const s = timeMs / 1000;
  const glint = Math.max(0, Math.sin(s * 2.2 + (element === 'fire' ? 0 : 1.7)));
  if (element === 'fire') {
    const p = (n: number) => n * size;
    return [
      polygon(
        [p(-0.27), p(-0.08), p(-0.14), p(-0.25), p(0.14), p(-0.25), p(0.27), p(-0.08), 0, p(0.3)],
        {
          fill: linear(0, p(-0.25), 0, p(0.3), [
            [0, colors.gemTop],
            [1, colors.gemBottom],
          ]),
          glow: { color: colors.gemGlow, blur: 0.3 },
        },
      ),
      polygon([p(-0.14), p(-0.25), p(0.14), p(-0.25), p(0.08), p(-0.08), p(-0.08), p(-0.08)], {
        fill: 'rgba(255,225,210,0.5)',
      }),
      polygon([p(-0.27), p(-0.08), p(-0.08), p(-0.08), 0, p(0.3)], {
        fill: 'rgba(255,255,255,0.18)',
      }),
      line([p(-0.27), p(-0.08), p(0.27), p(-0.08)], {
        color: 'rgba(255,255,255,0.4)',
        width: 0.025 * size,
      }),
      line([p(0.08), p(-0.08), 0, p(0.3)], { color: 'rgba(255,255,255,0.25)', width: 0.02 * size }),
      ...(glint > 0.7
        ? [sparkle(p(-0.12), p(-0.18), p(0.12) * (glint - 0.7) * 3.3, { fill: '#ffffff' })]
        : []),
    ];
  }
  const r = 0.23 * size;
  return [
    circle(0, 0, r, {
      fill: radial(-r * 0.35, -r * 0.4, r * 1.6, [
        [0, colors.gemTop],
        [0.45, '#4aa8ff'],
        [1, colors.gemBottom],
      ]),
      glow: { color: colors.gemGlow, blur: 0.3 },
    }),
    circle(0, 0, r * 0.6, { stroke: { color: 'rgba(255,255,255,0.35)', width: 0.025 * size } }),
    ellipse(-r * 0.35, -r * 0.42, r * 0.3, r * 0.17, {
      fill: 'rgba(255,255,255,0.85)',
      angle: -0.5,
    }),
    ...(glint > 0.7
      ? [sparkle(r * 0.45, -r * 0.5, 0.12 * size * (glint - 0.7) * 3.3, { fill: '#ffffff' })]
      : []),
  ];
}

export function gemShapes(level: Level, collected: readonly boolean[], timeMs: number): Shape[] {
  const s = timeMs / 1000;
  const shapes: Shape[] = [];
  level.gems.forEach((gem, index) => {
    if (collected[index] ?? false) return;
    const [x, y] = gem.at;
    const bob = Math.sin(s * 2.4 + index * 1.3) * 0.06;
    shapes.push(
      group(x + 0.5, y + 0.5 + bob, gemFigure(gem.element, 1, timeMs + index * 400), {
        tag: `gem:${index}:${gem.element}`,
      }),
    );
  });
  return shapes;
}

// ---------------------------------------------------------------------------------------------------------------
// Doors: 1 × 2 tiles in the rules, `at` the lower cell. Each is drawn wider and taller than its cells, so a character
// fits in the doorway, shows its owner's gem count and glows once open.

/** How long the door panels take to slide open after the door opens. */
const DOOR_OPEN_MS = 600;
/** Half the drawn width of a door, centred on its column: wider than a character (about 0.9 tiles). */
export const DOOR_HALF_W = 0.75;
/** Half the drawn width of two doors side by side, so they do not overlap. */
const NARROW_DOOR_HALF_W = 0.5;
/** Where the arch springs, in tiles from the top of the lower cell; the arch rises `halfW` above it. */
const DOOR_SPRING = -0.35;
/** Top of a door's arch, in tiles from the top of its lower cell. */
export const DOOR_TOP = DOOR_SPRING - DOOR_HALF_W;

export interface DoorInput {
  readonly open: boolean;
  readonly collected: number;
  /** Local time the door started opening, or `null` (open from the start, or seen already open). */
  readonly openedAt: number | null;
}

/**
 * `count` gems evenly spread along a door's outline, `radius` from its middle: up the left side from the floor
 * (`bottom`), over the arch centred on (0.5, `spring`) and down the right side. The first `lit` are in their colours,
 * the others dark.
 */
function ringGems(
  element: Element,
  count: number,
  lit: number,
  radius: number,
  spring: number,
  bottom: number,
  timeMs: number,
): Shape[] {
  const side = bottom - spring;
  const arch = Math.PI * radius;
  const length = side * 2 + arch;
  const at = (distance: number): [number, number] => {
    if (distance < side) return [0.5 - radius, bottom - distance];
    if (distance < side + arch) {
      const angle = Math.PI + ((distance - side) / arch) * Math.PI;
      return [0.5 + Math.cos(angle) * radius, spring + Math.sin(angle) * radius];
    }
    return [0.5 + radius, spring + (distance - side - arch)];
  };
  return Array.from({ length: count }, (_, index) => {
    const [x, y] = at(((index + 0.5) * length) / count);
    const on = index < lit;
    // Two thirds the size of the gems in the level.
    return group(
      x,
      y,
      on ? gemFigure(element, 2 / 3, timeMs) : gemFigure(element, 2 / 3),
      on ? { tag: 'door-gem:on' } : { alpha: 0.3, tag: 'door-gem:off' },
    );
  });
}

/** A small emblem: a flame or a droplet, centred on (0, 0), `size` tiles tall. */
export function emblem(element: Element, size: number, fill: string): Shape {
  const k = size / 1;
  const commands =
    element === 'fire'
      ? ([
          ['M', 0, 0.5 * k],
          ['C', 0.3 * k, 0.5 * k, 0.36 * k, 0.2 * k, 0.32 * k, 0.02 * k],
          ['C', 0.28 * k, -0.18 * k, 0.12 * k, -0.22 * k, 0.04 * k, -0.5 * k],
          ['C', -0.06 * k, -0.3 * k, -0.18 * k, -0.28 * k, -0.18 * k, -0.12 * k],
          ['C', -0.24 * k, -0.18 * k, -0.3 * k, -0.22 * k, -0.32 * k, -0.28 * k],
          ['C', -0.4 * k, -0.05 * k, -0.36 * k, 0.5 * k, 0, 0.5 * k],
          ['Z'],
        ] as const)
      : ([
          ['M', 0, -0.5 * k],
          ['C', 0.08 * k, -0.3 * k, 0.34 * k, -0.08 * k, 0.34 * k, 0.16 * k],
          ['C', 0.34 * k, 0.36 * k, 0.18 * k, 0.5 * k, 0, 0.5 * k],
          ['C', -0.18 * k, 0.5 * k, -0.34 * k, 0.36 * k, -0.34 * k, 0.16 * k],
          ['C', -0.34 * k, -0.08 * k, -0.08 * k, -0.3 * k, 0, -0.5 * k],
          ['Z'],
        ] as const);
  return path(commands, { fill });
}

export function doorShapes(
  level: Level,
  doors: Readonly<Record<Element, DoorInput>>,
  timeMs: number,
): Shape[] {
  const totals = gemTotals(level);
  const s = timeMs / 1000;
  const shapes: Shape[] = [];
  // Doors in neighbouring columns are drawn narrower, so their frames do not overlap.
  const [fireX, fireY] = level.doors.fire;
  const [waterX, waterY] = level.doors.water;
  const halfW =
    Math.abs(fireX - waterX) < 1.5 && Math.abs(fireY - waterY) < 2
      ? NARROW_DOOR_HALF_W
      : DOOR_HALF_W;
  for (const element of ELEMENTS) {
    const [x, y] = level.doors[element];
    const door = doors[element];
    const colors = PALETTE[element];
    const openness = door.open
      ? door.openedAt === null
        ? 1
        : easeOut((timeMs - door.openedAt) / DOOR_OPEN_MS)
      : 0;
    const pulse = 0.75 + 0.25 * Math.sin(s * 3);
    const left = 0.5 - halfW;
    const right = 0.5 + halfW;
    const spring = DOOR_SPRING;
    const top = spring - halfW;
    const bottom = 1;
    const inner = 0.14;
    const innerW = right - left - inner * 2;
    const arch = (inset: number) =>
      [
        ['M', left + inset, bottom],
        ['L', left + inset, spring],
        ['A', 0.5, spring, (right - left) / 2 - inset, Math.PI, Math.PI * 2],
        ['L', right - inset, bottom],
        ['Z'],
      ] as const;
    const panelW = (innerW / 2) * (1 - openness * 0.85);
    const panelH = bottom - spring;
    const children: Shape[] = [
      path(arch(0), {
        fill: linear(0, top, 0, bottom, [
          [0, PALETTE.door.frameLight],
          [0.25, PALETTE.door.frame],
          [1, PALETTE.door.frameDark],
        ]),
        stroke: { color: door.open ? colors.light : PALETTE.door.frameLight, width: 0.04 },
        ...(door.open ? { glow: { color: colors.glow, blur: 0.6 * pulse } } : {}),
      }),
      path(arch(inner), {
        fill: door.open
          ? radial(0.5, 0.2, 1.1, [
              [0, '#ffffff'],
              [0.3, colors.light],
              [1, colors.outer],
            ])
          : PALETTE.door.inside,
      }),
      // Panels, from the spring of the arch to the floor: closed they meet in the middle; open they slide to the sides.
      rect(left + inner, spring, panelW, panelH, { fill: PALETTE.door.panel }),
      rect(right - inner - panelW, spring, panelW, panelH, { fill: PALETTE.door.panel }),
      rect(left + inner + panelW - 0.03, spring, 0.03, panelH, { fill: PALETTE.door.panelLine }),
      rect(right - inner - panelW, spring, 0.03, panelH, { fill: PALETTE.door.panelLine }),
      group(
        0.5,
        0.25,
        [emblem(element, 0.5, door.open ? '#ffffff' : withAlpha(colors.light, 0.55))],
        {
          alpha: 1 - openness * 0.6,
        },
      ),
      // The door's gems spread along its outline, from the left foot to the right one: lit once collected, dark until then. Without gems, one
      // lit keystone in the owner's gem shape.
      ...(totals[element] === 0
        ? [group(0.5, top + 0.08, gemFigure(element, 0.5, timeMs))]
        : ringGems(
            element,
            totals[element],
            door.collected,
            halfW - inner / 2,
            spring,
            bottom,
            timeMs,
          )),
    ];
    shapes.push(group(x, y, children, { tag: `door:${element}:${door.open ? 'open' : 'closed'}` }));
  }
  return shapes;
}
