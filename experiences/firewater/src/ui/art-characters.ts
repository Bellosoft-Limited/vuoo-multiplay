// The two characters (GDD §7): Fire is a flame with flickering tongues, Water a smooth droplet with one tip. They
// differ by shape as well as colour, both have a face turned towards where they move, and both glow. Motion
// (lean, squash, run bob, flicker, blink) comes only from the interpolated speed and the local time.
import { BODY_H, BODY_W, type Element } from '../contracts.js';
import { MAX_SPEED } from '../rules/physics.js';
import {
  circle,
  clamp,
  ellipse,
  fract,
  group,
  linear,
  PALETTE,
  path,
  type PathCommand,
  type Shape,
} from './art-shapes.js';

/** Height of the figure in its own units (bottom centre at 0, 0; y up is negative). */
const FIGURE_H = 1.36;
/** Drawn a little larger than the body box, so the faces read from across the room. */
const FIGURE_SCALE = 0.98;

interface Flicker {
  readonly tip: number;
  readonly left: number;
  readonly right: number;
  readonly lean: number;
}

function flamePath({ tip, left, right, lean }: Flicker): PathCommand[] {
  return [
    ['M', 0, 0],
    ['C', 0.3, 0, 0.45, -0.17, 0.45, -0.43],
    ['C', 0.45, -0.66, 0.37, -0.8, 0.33 + right * 0.4 + lean * 0.5, -1 + right],
    ['C', 0.24, -0.9, 0.16, -0.87, 0.12, -0.86],
    ['C', 0.16 + lean * 0.4, -1.04, 0.1 + lean * 0.8, -1.18, 0.02 + lean, -1.36 + tip],
    ['C', -0.1 + lean * 0.8, -1.22, -0.16 + lean * 0.3, -1.08, -0.14, -0.95],
    ['C', -0.2, -0.98, -0.26, -1.04, -0.31 + left * 0.4 + lean * 0.5, -1.1 + left],
    ['C', -0.4, -0.92, -0.45, -0.7, -0.45, -0.43],
    ['C', -0.45, -0.17, -0.3, 0, 0, 0],
    ['Z'],
  ];
}

function dropletPath(lean: number, wobble: number): PathCommand[] {
  const w = 0.45 + wobble;
  return [
    ['M', lean, -1.34],
    ['C', 0.08 + lean * 0.6, -1.12, w, -0.82, w, -0.45],
    ['C', w, -0.17, 0.25, 0, 0, 0],
    ['C', -0.25, 0, -w, -0.17, -w, -0.45],
    ['C', -w, -0.82, -0.08 + lean * 0.6, -1.12, lean, -1.34],
    ['Z'],
  ];
}

function face(element: Element, look: number, s: number): Shape[] {
  const colors = PALETTE[element];
  // A short blink every few seconds, out of step between the two.
  const blink = fract(s / 3.4 + (element === 'fire' ? 0 : 0.5)) < 0.035;
  const eyeY = -0.5;
  const shapes: Shape[] = [];
  for (const side of [-1, 1]) {
    const ex = side * 0.135 + look;
    if (blink) {
      shapes.push(
        path(
          [
            ['M', ex - 0.07, eyeY],
            ['Q', ex, eyeY + 0.04, ex + 0.07, eyeY],
          ],
          { stroke: { color: colors.ink, width: 0.03, cap: 'round' } },
        ),
      );
      continue;
    }
    shapes.push(
      ellipse(ex, eyeY, 0.085, 0.11, { fill: '#ffffff' }),
      circle(ex + look * 0.4, eyeY + 0.015, 0.052, { fill: colors.ink }),
      circle(ex + look * 0.4 - 0.018, eyeY - 0.02, 0.018, { fill: '#ffffff' }),
    );
  }
  shapes.push(
    ellipse(-0.24 + look, -0.35, 0.055, 0.032, { fill: colors.cheek }),
    ellipse(0.24 + look, -0.35, 0.055, 0.032, { fill: colors.cheek }),
  );
  shapes.push(
    element === 'fire'
      ? path(
          [
            ['M', -0.075 + look, -0.33],
            ['Q', look, -0.25, 0.075 + look, -0.33],
          ],
          { stroke: { color: colors.mouth, width: 0.035, cap: 'round' } },
        )
      : path([['M', -0.06 + look, -0.33], ['Q', look, -0.23, 0.06 + look, -0.33], ['Z']], {
          fill: colors.mouth,
        }),
  );
  return shapes;
}

export interface FigureMotion {
  /** Horizontal and vertical speed in tiles per second (y down). */
  readonly vx: number;
  readonly vy: number;
  readonly facing: -1 | 1;
  readonly timeMs: number;
  readonly face: boolean;
  readonly glow: boolean;
}

/** The figure in its own frame: bottom centre at (0, 0), about 0.9 × 1.36 units. */
export function figure(element: Element, motion: FigureMotion): Shape[] {
  const s = motion.timeMs / 1000;
  const colors = PALETTE[element];
  const look = motion.facing * 0.06;
  // The tip trails behind the movement.
  const trail = clamp(-motion.vx * 0.03, -0.18, 0.18);
  const glow = motion.glow ? { glow: { color: colors.glow, blur: 0.7 } } : {};
  const shapes: Shape[] = [];
  if (element === 'fire') {
    const outer: Flicker = {
      tip: 0.05 * Math.sin(s * 11) + 0.03 * Math.sin(s * 17.3),
      left: 0.05 * Math.sin(s * 13.1 + 1),
      right: 0.05 * Math.sin(s * 9.7 + 2),
      lean: trail + 0.03 * Math.sin(s * 7),
    };
    const innerFlicker: Flicker = {
      tip: 0.06 * Math.sin(s * 12.4 + 0.5),
      left: 0.05 * Math.sin(s * 10.2 + 2.2),
      right: 0.05 * Math.sin(s * 14.6 + 0.7),
      lean: trail * 0.7,
    };
    shapes.push(
      path(flamePath(outer), {
        fill: linear(0, -FIGURE_H, 0, 0, [
          [0, colors.outerTop],
          [0.55, colors.outer],
          [1, '#e8431c'],
        ]),
        ...glow,
      }),
      group(
        0,
        -0.02,
        [
          path(flamePath(innerFlicker), {
            fill: linear(0, -FIGURE_H, 0, 0, [
              [0, colors.inner],
              [1, colors.innerBottom],
            ]),
          }),
        ],
        { scale: 0.66 },
      ),
    );
  } else {
    const wobble = 0.015 * Math.sin(s * 6.1);
    shapes.push(
      path(dropletPath(trail, wobble), {
        fill: linear(0, -FIGURE_H, 0, 0, [
          [0, colors.outerTop],
          [0.5, colors.inner],
          [1, colors.outer],
        ]),
        ...glow,
      }),
      ellipse(-0.23, -0.68, 0.055, 0.15, { fill: 'rgba(255,255,255,0.65)', angle: 0.45 }),
      circle(-0.13, -0.9, 0.03, { fill: 'rgba(255,255,255,0.75)' }),
    );
  }
  if (motion.face) shapes.push(...face(element, look, s));
  return shapes;
}

/**
 * Running, as drawn: faster than half the running speed along the ground. Slower sideways motion is a rider on a moving
 * platform standing still (the ferry: 2.5 tiles/s), or the start and end of a run, which take under 0.1 s.
 */
const RUN_VX = MAX_SPEED / 2;
/** The run bob, rad/s: the body rises and touches down again at each step. */
const RUN_BOB = 14;

/** Whether the figure runs (and bobs) at this speed. The sound steps exactly when it does. */
export function isRunning(motion: { readonly vx: number; readonly vy: number }): boolean {
  return Math.abs(motion.vx) > RUN_VX && Math.abs(motion.vy) < 0.5;
}

/** Which stride of the run bob is on screen at `timeMs`: a new one starts as the body touches down (a footfall). */
export function strideAt(timeMs: number): number {
  return Math.floor(((timeMs / 1000) * RUN_BOB) / Math.PI);
}

export interface CharacterPose {
  /** Top-left corner of the body box, in tiles. */
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly facing: -1 | 1;
}

/**
 * A character standing in its body box: anchored at the bottom centre, leaning into its run, stretched while
 * rising and squashed while falling. `ghost` draws it faded (a free or offline seat).
 */
export function characterShape(
  element: Element,
  pose: CharacterPose,
  timeMs: number,
  ghost: boolean,
): Shape {
  const s = timeMs / 1000;
  const bob = isRunning(pose) ? Math.abs(Math.sin(s * RUN_BOB)) * 0.05 : 0;
  const stretch = clamp(-pose.vy * 0.012, -0.12, 0.14);
  const breathe = 0.02 * Math.sin(s * 3.2 + (element === 'fire' ? 0 : 1.5));
  const sy = (1 + stretch + breathe) * FIGURE_SCALE;
  const sx = (1 - stretch * 0.6 - breathe * 0.5) * FIGURE_SCALE;
  const cx = pose.x + BODY_W / 2;
  const by = pose.y + BODY_H;
  return group(
    0,
    0,
    [
      ellipse(cx, by - 0.02, 0.34, 0.06, { fill: 'rgba(0,0,0,0.28)' }),
      group(
        cx,
        by - bob,
        figure(element, {
          vx: pose.vx,
          vy: pose.vy,
          facing: pose.facing,
          timeMs,
          face: true,
          glow: !ghost,
        }),
        { sx, sy, angle: clamp(pose.vx * 0.02, -0.12, 0.12) },
      ),
    ],
    { alpha: ghost ? 0.4 : 1, tag: `character:${element}` },
  );
}

/** The element as an icon `height` tiles tall centred on (x, y), facing the viewer. */
export function elementIcon(
  element: Element,
  x: number,
  y: number,
  height: number,
  options: { readonly face?: boolean; readonly timeMs?: number; readonly alpha?: number } = {},
): Shape {
  return group(
    x,
    y + height / 2,
    figure(element, {
      vx: 0,
      vy: 0,
      facing: 1,
      timeMs: options.timeMs ?? 0,
      face: options.face ?? false,
      glow: (options.alpha ?? 1) === 1,
    }),
    {
      scale: height / FIGURE_H,
      ...(options.alpha === undefined ? {} : { alpha: options.alpha }),
      tag: `icon:${element}`,
    },
  );
}
