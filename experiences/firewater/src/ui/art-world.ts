// The level drawn in shapes (GDD §5, §7): the stone background and tiles (static, cached by the renderer), pools sunk
// half a tile, levers and hold buttons, movers with their path, gems and doors. All art is drawn here in code; Fire
// and Water differ by shape as well as colour (angular Fire gems, round Water gems; lava bubbles, water waves, acid
// bubbling green). Pure: positions come from the level and the view state, motion from `timeMs`.
import { ELEMENTS, GRID_H, GRID_W, type Element, type Pool } from '../contracts.js';
import { gemTotals, isPoolTile, poolAt, tileAt, TILES, type Level } from '../rules/level.js';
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
  text,
  unit,
  withAlpha,
  type Shape,
} from './art-shapes.js';

function pick<T>(list: readonly [T, ...T[]], value: number): T {
  return list[Math.floor(value * list.length) % list.length] ?? list[0];
}

const isSolid = (level: Level, x: number, y: number): boolean =>
  x < 0 || y < 0 || x >= GRID_W || y >= GRID_H || tileAt(level, x, y) === TILES.solid;

/** Solid or a pool (a pool is floor sunk half a tile): what hides the faces of a neighbouring block. */
const isFloor = (level: Level, x: number, y: number): boolean =>
  isSolid(level, x, y) || isPoolTile(tileAt(level, x, y));

/** Runs `[x0, x1)` of consecutive cells in row `y` that satisfy `test`. */
function runs(y: number, test: (x: number, y: number) => boolean): [number, number][] {
  const out: [number, number][] = [];
  let x = 0;
  while (x < GRID_W) {
    if (!test(x, y)) {
      x += 1;
      continue;
    }
    let end = x + 1;
    while (end < GRID_W && test(end, y)) end += 1;
    out.push([x, end]);
    x = end;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Static: background and tiles.

/** Dark navy stone with faint staggered bricks; bricks hidden behind solid tiles are skipped. */
export function backgroundShapes(level: Level): Shape[] {
  const random = seededRandom(hashString(level.id));
  const shapes: Shape[] = [
    rect(0, 0, GRID_W, GRID_H, {
      fill: linear(0, 0, 0, GRID_H, [
        [0, PALETTE.sky[0]],
        [1, PALETTE.sky[1]],
      ]),
      tag: 'sky',
    }),
  ];
  for (let row = 0; row < GRID_H * 2; row += 1) {
    const y = row / 2;
    const cellY = Math.floor(y);
    for (let x = row % 2 === 0 ? 0 : -0.5; x < GRID_W; x += 1) {
      const shade = random();
      const crack = random();
      if (isSolid(level, Math.floor(x), cellY) && isSolid(level, Math.floor(x + 0.96), cellY)) {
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

/** Stone blocks with a soft lit top edge, one-way ledges, pool beds and a vignette. */
export function tileShapes(level: Level): Shape[] {
  const random = seededRandom(hashString(level.id) ^ 0x9e3779b9);
  const solid = (x: number, y: number) => isSolid(level, x, y);
  const floor = (x: number, y: number) => isFloor(level, x, y);
  const inGrid = (x: number, y: number) => x >= 0 && y >= 0 && x < GRID_W && y < GRID_H;
  const shapes: Shape[] = [];

  for (let y = 0; y < GRID_H; y += 1) {
    // Mortar under each run of blocks, slightly taller so rows never show a seam.
    for (const [x0, x1] of runs(y, (x) => tileAt(level, x, y) === TILES.solid)) {
      shapes.push(rect(x0, y - 0.01, x1 - x0, 1.02, { fill: PALETTE.stoneMortar, tag: 'solid' }));
    }
    // Blocks two tiles long, staggered row by row like masonry (one tile long at the end of a run).
    for (const [x0, x1] of runs(y, (x) => tileAt(level, x, y) === TILES.solid)) {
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
    for (let x = 0; x < GRID_W; x += 1) {
      const tile = tileAt(level, x, y);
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
    for (const [x0, x1] of runs(y, (x) => solid(x, y) && inGrid(x, y) && !floor(x, y - 1))) {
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
    for (const [x0, x1] of runs(y, (x) => solid(x, y) && inGrid(x, y) && !floor(x, y + 1))) {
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
    for (const [x0, x1] of runs(y, (x) => tileAt(level, x, y) === TILES.oneWay)) {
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
    rect(0, 0, GRID_W, GRID_H, {
      fill: radial(GRID_W / 2, GRID_H / 2, 19, [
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
// Devices and movers. Each device has a link colour; the movers it drives carry a light of the same colour.

export const linkColor = (deviceIndex: number): string =>
  PALETTE.links[deviceIndex % PALETTE.links.length] ?? PALETTE.links[0];

/** How long a lever takes to swing after a toggle. */
const LEVER_SWING_MS = 160;
const LEVER_ANGLE = 0.62;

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
        group(
          x,
          y,
          [
            group(
              0.5,
              0.84,
              [
                rect(-0.035, -0.6, 0.07, 0.6, { r: 0.03, fill: PALETTE.metalLight }),
                circle(0, -0.63, 0.11, {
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
          { tag: `lever:${index}:${on ? 'on' : 'off'}` },
        ),
      );
    } else {
      shapes.push(
        group(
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
          { tag: `button:${index}:${on ? 'pressed' : 'up'}` },
        ),
      );
    }
  });
  return shapes;
}

function arrowHead(x: number, y: number, dx: number, dy: number): Shape {
  const size = 0.16;
  const px = -dy;
  const py = dx;
  return polygon(
    [
      x + dx * size,
      y + dy * size,
      x - dx * size * 0.4 + px * size * 0.8,
      y - dy * size * 0.4 + py * size * 0.8,
      x - dx * size * 0.4 - px * size * 0.8,
      y - dy * size * 0.4 - py * size * 0.8,
    ],
    { fill: PALETTE.path },
  );
}

function hazardStripes(w: number, h: number, color: string): Shape[] {
  const stripes: Shape[] = [];
  for (let k = -h; k < w + h; k += 0.4) {
    stripes.push(polygon([k, h, k + h, 0, k + h + 0.2, 0, k + 0.2, h], { fill: color }));
  }
  return stripes;
}

export function moverShapes(
  level: Level,
  positions: readonly (readonly [number, number])[],
  active: readonly boolean[],
): Shape[] {
  const deviceIndex = new Map(level.devices.map((device, index) => [device.id, index]));
  const paths: Shape[] = [];
  const boxes: Shape[] = [];
  level.movers.forEach((mover, index) => {
    const [w, h] = mover.size;
    const [fx, fy] = mover.from;
    const [tx, ty] = mover.to;
    const [mx, my] = positions[index] ?? [fx, fy];
    if (fx !== tx || fy !== ty) {
      const ax = fx + w / 2;
      const ay = fy + h / 2;
      const bx = tx + w / 2;
      const by = ty + h / 2;
      const length = Math.hypot(bx - ax, by - ay);
      const dx = (bx - ax) / length;
      const dy = (by - ay) / length;
      paths.push(
        group(
          0,
          0,
          [
            line([ax, ay, bx, by], {
              color: PALETTE.path,
              width: 0.07,
              dash: [0.001, 0.2],
              cap: 'round',
            }),
            arrowHead(bx, by, dx, dy),
            arrowHead(ax, ay, -dx, -dy),
          ],
          { tag: `mover-path:${index}` },
        ),
      );
    }
    const links = mover.triggeredBy
      .map((id) => deviceIndex.get(id))
      .filter((value): value is number => value !== undefined);
    const lights = links.map((device, k) => {
      const on = active[device] ?? false;
      const color = linkColor(device);
      const cx = w / 2 + (k - (links.length - 1) / 2) * 0.22;
      const cy = mover.kind === 'gate' && h > w ? 0.11 : h / 2;
      return circle(cx, cy, 0.07, {
        fill: on ? color : withAlpha(color, 0.35),
        stroke: { color: 'rgba(0,0,0,0.35)', width: 0.02 },
        ...(on ? { glow: { color, blur: 0.25 } } : {}),
      });
    });
    const clip = { x: 0, y: 0, w, h, r: mover.kind === 'platform' ? 0.12 : 0.06 };
    let body: Shape[];
    if (mover.kind === 'platform') {
      body = [
        rect(0, 0, w, h, { fill: PALETTE.platform }),
        ...hazardStripes(w, h, PALETTE.platformStripe),
        rect(0, 0, w, 0.1, { fill: PALETTE.platformTop }),
        rect(0, h - 0.1, w, 0.1, { fill: PALETTE.platformBottom }),
      ];
    } else {
      const vertical = h >= w;
      const bars: Shape[] = [];
      const span = vertical ? w : h;
      const along = vertical ? h : w;
      for (let k = 0.2; k < span - 0.1; k += 0.3) {
        bars.push(
          vertical
            ? rect(k - 0.04, 0, 0.08, h, { fill: PALETTE.gateBar })
            : rect(0, k - 0.04, w, 0.08, { fill: PALETTE.gateBar }),
        );
      }
      for (let k = 0.45; k < along; k += 1) {
        bars.push(
          vertical
            ? rect(0, k, w, 0.1, { fill: PALETTE.metalDark })
            : rect(k, 0, 0.1, h, { fill: PALETTE.metalDark }),
        );
      }
      const capW = vertical ? w : 0.22;
      const capH = vertical ? 0.22 : h;
      body = [
        rect(0, 0, w, h, { fill: PALETTE.gate }),
        ...bars,
        group(
          0,
          0,
          [rect(0, 0, capW, capH, { fill: '#2a2f45' }), ...hazardStripes(capW, capH, '#ffd23f')],
          {
            clip: { x: 0, y: 0, w: capW, h: capH },
          },
        ),
        group(
          vertical ? 0 : w - capW,
          vertical ? h - capH : 0,
          [rect(0, 0, capW, capH, { fill: '#2a2f45' }), ...hazardStripes(capW, capH, '#ffd23f')],
          { clip: { x: 0, y: 0, w: capW, h: capH } },
        ),
      ];
    }
    boxes.push(
      group(
        mx,
        my,
        [
          rect(0.05, 0.1, w, h, { r: clip.r, fill: 'rgba(0,0,0,0.3)' }),
          group(0, 0, body, { clip }),
          rect(0, 0, w, h, { r: clip.r, stroke: { color: 'rgba(0,0,0,0.3)', width: 0.03 } }),
          ...lights,
        ],
        { tag: `mover:${index}:${mover.kind}` },
      ),
    );
  });
  return [...paths, ...boxes];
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
// Doors: 1 × 2 tiles, `at` the lower cell. Each shows its owner's gem count and glows once open.

/** How long the door panels take to slide open after the door opens. */
const DOOR_OPEN_MS = 600;

export interface DoorInput {
  readonly open: boolean;
  readonly collected: number;
  /** Local time the door started opening, or `null` (open from the start, or seen already open). */
  readonly openedAt: number | null;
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
  countText: (collected: number, total: number) => string,
): Shape[] {
  const totals = gemTotals(level);
  const s = timeMs / 1000;
  const shapes: Shape[] = [];
  // Doors side by side would overlap their counts: Water's count then sits a step higher.
  const [fireX, fireY] = level.doors.fire;
  const [waterX, waterY] = level.doors.water;
  const crowded = Math.abs(fireX - waterX) < 1.5 && Math.abs(fireY - waterY) < 1;
  for (const element of ELEMENTS) {
    const [x, y] = level.doors[element];
    const door = doors[element];
    const colors = PALETTE[element];
    const raise = crowded && element === 'water' ? 0.55 : 0;
    const openness = door.open
      ? door.openedAt === null
        ? 1
        : easeOut((timeMs - door.openedAt) / DOOR_OPEN_MS)
      : 0;
    const pulse = 0.75 + 0.25 * Math.sin(s * 3);
    const left = 0.06;
    const right = 0.94;
    const spring = -0.5;
    const bottom = 1;
    const inner = 0.13;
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
    const children: Shape[] = [
      path(arch(0), {
        fill: linear(0, -0.95, 0, 1, [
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
      // Panels: closed they meet in the middle; open they slide to the sides.
      rect(left + inner, -0.32, panelW, 1.32, { fill: PALETTE.door.panel }),
      rect(right - inner - panelW, -0.32, panelW, 1.32, { fill: PALETTE.door.panel }),
      rect(left + inner + panelW - 0.03, -0.32, 0.03, 1.32, { fill: PALETTE.door.panelLine }),
      rect(right - inner - panelW, -0.32, 0.03, 1.32, { fill: PALETTE.door.panelLine }),
      group(
        0.5,
        0.2,
        [emblem(element, 0.42, door.open ? '#ffffff' : withAlpha(colors.light, 0.55))],
        {
          alpha: 1 - openness * 0.6,
        },
      ),
      // Keystone: the owner's gem shape.
      group(0.5, -0.86, gemFigure(element, 0.5, timeMs)),
    ];
    if (totals[element] > 0) {
      const cy = Math.max(y - 1.45 - raise, 1.3 + raise);
      children.push(
        group(0.5, cy - y, [
          rect(-0.62, -0.22, 1.24, 0.44, {
            r: 0.22,
            fill: PALETTE.ui.panel,
            stroke: {
              color: withAlpha(door.open ? colors.light : '#ffffff', door.open ? 0.9 : 0.18),
              width: 0.03,
            },
          }),
          group(-0.34, 0, gemFigure(element, 0.55, timeMs)),
          text(0.14, 0, countText(door.collected, totals[element]), {
            size: 0.3,
            fill: door.open ? colors.light : PALETTE.ui.text,
            maxWidth: 0.7,
            tag: `door-count:${element}`,
          }),
        ]),
      );
    }
    shapes.push(group(x, y, children, { tag: `door:${element}:${door.open ? 'open' : 'closed'}` }));
  }
  return shapes;
}
