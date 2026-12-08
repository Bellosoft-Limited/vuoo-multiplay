// The panel as shapes (GDD §7, "Big screen"): pure, so it is unit-tested without a canvas. It turns the panel and its
// obstacles, the interpolated bar and ball, the match progress and the short effects (a point, a ball falling into a
// trap, a bomb going off) into a
// `Scene`: the 1000 × 1200 panel space, flipped so `y` grows downwards as on a canvas, inside a frame whose sides are
// the walls. A renderer only turns the shapes into pixels. Texts arrive already translated.
import { PANEL_SPACE, type LossCause, type MatchPhase } from '../contracts.js';
import type { PanelSpec } from '../rules/panel.js';
import {
  BALL_R,
  BAR_THICKNESS,
  BARRIER_HALF,
  BOTTOM_ZONE,
  moverAt,
  SPAWN_GRACE_TICKS,
  type Bar,
  type Point,
} from '../rules/physics.js';
import { SIDE_COLORS } from './sides.js';

export interface Stroke {
  readonly color: string;
  readonly width: number;
  readonly dash?: readonly number[];
}

/** A radial gradient between two circles, as the canvas draws it; `stops` are `[offset 0..1, colour]`. */
export interface RadialFill {
  readonly kind: 'radial';
  readonly x0: number;
  readonly y0: number;
  readonly r0: number;
  readonly x1: number;
  readonly y1: number;
  readonly r1: number;
  readonly stops: readonly (readonly [number, string])[];
}

export interface CircleShape {
  readonly kind: 'circle';
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly fill?: string | RadialFill;
  readonly stroke?: Stroke;
}

export interface RectShape {
  readonly kind: 'rect';
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly fill?: string;
  readonly stroke?: Stroke;
}

export interface PolylineShape {
  readonly kind: 'polyline';
  /** Flat list of x, y pairs. */
  readonly points: readonly number[];
  readonly closed?: boolean;
  readonly fill?: string;
  readonly stroke?: Stroke;
}

export interface TextShape {
  readonly kind: 'text';
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly size: number;
  readonly color: string;
  /** An outline drawn under the fill, so the text reads over anything. */
  readonly outline?: Stroke;
}

export interface GroupShape {
  readonly kind: 'group';
  readonly alpha: number;
  /** Moves the children by this much. */
  readonly dx?: number;
  readonly dy?: number;
  readonly children: readonly Shape[];
}

export type Shape = CircleShape | RectShape | PolylineShape | TextShape | GroupShape;

export interface Scene {
  readonly width: number;
  readonly height: number;
  /** Behind the panel (letterboxing). */
  readonly background: string;
  /** Drawn in order. */
  readonly shapes: readonly Shape[];
}

export const COLORS = {
  background: '#0b1020',
  panel: '#151c2e',
  wall: '#3a4763',
  wallLight: '#56658a',
  wallShade: '#26314d',
  openEdge: '#ff5a5f',
  lit: '#ffd166',
  scored: '#2bb673',
  scoredLight: '#6ee7a8',
  scoredDark: '#178a4b',
  check: '#ffffff',
  bar: '#e9eef5',
  barAtLimit: '#ff5a5f',
  ball: '#f7f9fc',
  ballShade: '#c9d2e3',
  grace: '#7cc4ff',
  bottomZone: 'rgba(255,209,102,0.2)',
  bottomLine: '#ffd166',
  trap: '#ff5a5f',
  pop: '#5ce09a',
  popOutline: '#0b1020',
  penalty: '#ff6b6b',
  blast: '#ffb020',
  bombBody: '#1a1d24',
  bombShine: '#5b6170',
  fuse: '#c8a165',
  spark: '#ffcf3f',
  barrier: '#a9b4cc',
  barrierLight: '#e3e8f2',
  barrierShade: '#58627c',
  moverTrack: 'rgba(236,72,153,0.55)',
} as const;

/** The colours of a hole: its raised rim (lit from the top left), its dark depth, its lower inner wall and its number. */
export interface WellPalette {
  readonly rimLight: string;
  readonly rimDark: string;
  readonly deep: string;
  readonly wall: string;
  readonly number: string;
}

/** An open hole, the lit target and the trap that took the ball. */
export const WELLS = {
  open: {
    rimLight: '#6b7ca8',
    rimDark: '#1c2540',
    deep: '#020309',
    wall: '#2a3654',
    number: '#b4bfda',
  },
  lit: {
    rimLight: '#ffe7a3',
    rimDark: '#a87a10',
    deep: '#120d02',
    wall: '#5e4a12',
    number: '#ffd166',
  },
  trap: {
    rimLight: '#ffa3a6',
    rimDark: '#9c2027',
    deep: '#150306',
    wall: '#5a1820',
    number: '#ff8a8d',
  },
  bomb: {
    rimLight: '#ffb47a',
    rimDark: '#7a2410',
    deep: '#0d0503',
    wall: '#4a1a0c',
    number: '#ffb47a',
  },
  mover: {
    rimLight: '#f9a8d4',
    rimDark: '#9d174d',
    deep: '#0f0309',
    wall: '#4c0f2c',
    number: '#f9a8d4',
  },
} as const satisfies Record<string, WellPalette>;

/** Width of a hole's raised rim. */
const RIM = 6;

/** Width of the frame around the panel; its two sides are the walls. */
export const FRAME = 28;
/** The scene: the panel inside its frame. */
export const SCENE_SIZE = {
  width: PANEL_SPACE.width + 2 * FRAME,
  height: PANEL_SPACE.height + 2 * FRAME,
} as const;
/** A ball falling into a trap shrinks into it over this long. */
export const FALL_MS = 450;
/** A ball off a side drops out of the panel over this long. */
export const DROP_MS = 600;
/** The "+1" over a scored target rises and fades over this long. */
export const POP_MS = 1100;

/** One pulse of the lit target's ring. */
export const PULSE_MS = 1000;
/** Half a blink of a protected ball. */
export const BLINK_MS = 160;
const LABEL_GAP = 36;
const LABEL_SIZE = 34;
const POP_SIZE = 96;
/** Size of the triangle handle at each end of the bar. */
const HANDLE = 44;

export interface SceneBall {
  /** Centre, in panel space (`y` up). */
  readonly x: number;
  readonly y: number;
  readonly graceEndTick: number | null;
}

/** A short effect started by an event at local time `startMs`; it is drawn from then until it ends. */
export type SceneEffect =
  | {
      /**
       * The ball fell from where it was last seen into what took it, whose centre is `to` (a trap, a bomb or a moving
       * hole), or off a side (`to` null). `blast`: it was a bomb, which goes off.
       */
      readonly kind: 'fall';
      readonly to: Point | null;
      readonly from: Point;
      readonly blast: boolean;
      readonly startMs: number;
    }
  | {
      /** A point: a burst on the scored hole and its text rising from it. */
      readonly kind: 'score';
      readonly hole: number;
      readonly text: string;
      readonly startMs: number;
    }
  | {
      /** A bomb took a point: its text rises from the bomb in red. */
      readonly kind: 'penalty';
      readonly at: Point;
      readonly text: string;
      readonly startMs: number;
    };

/** How long an effect lasts. */
export function effectMs(effect: SceneEffect): number {
  if (effect.kind === 'score' || effect.kind === 'penalty') return POP_MS;
  return effect.to === null ? DROP_MS : FALL_MS;
}

export interface SceneInput {
  /** The panel played: its obstacles only when the room turns them on. */
  readonly panel: PanelSpec;
  readonly openSides: boolean;
  /** The room's speed: how fast the moving holes slide. */
  readonly speed: number;
  readonly phase: MatchPhase;
  readonly bar: Bar;
  readonly atLimit: boolean;
  readonly ball: SceneBall | null;
  /** Simulation tick being drawn (fractional). */
  readonly tick: number;
  /** Match time being drawn (fractional): where the moving holes are. */
  readonly elapsedTicks: number;
  /** Index of the lit target in `panel.targets`: also how many targets were scored. */
  readonly target: number;
  readonly lowerBar: boolean;
  /** While `lowerBar`: what took the ball, and its index in the panel's `holes`, `bombs` or `movers`; ringed in red. */
  readonly lostCause: LossCause | null;
  readonly lostHole: number | null;
  /** Effects in progress; one not started yet or already over is skipped. */
  readonly effects: readonly SceneEffect[];
  /** Local time, for the pulse, the blink and the effects. */
  readonly timeMs: number;
  /** "Target" over the lit target, already translated. */
  readonly targetLabel: string;
  /** The number written in each hole, by index, already formatted for the locale. */
  readonly holeNumbers: readonly string[];
}

/** Canvas `y` of a panel height. */
const flip = (y: number) => PANEL_SPACE.height - y;

/** Holes already scored, in the order they were; `target` is the lit target, so also how many were scored. */
export function scoredHoles(panel: PanelSpec, phase: MatchPhase, target: number): number[] {
  if (phase === 'lobby' || phase === 'countdown') return [];
  return panel.targets.slice(0, target).filter((hole) => hole < panel.holes.length);
}

/** The hole of the lit target; `null` before "go", after the match and once every target is scored. */
export function litHole(panel: PanelSpec, phase: MatchPhase, target: number): number | null {
  if (phase !== 'playing' && phase !== 'paused') return null;
  return panel.targets[target] ?? null;
}

/** How much of a protected ball's protection is left, 1 at its spawn to 0; `null` for an ordinary ball. */
export function graceLeft(ball: SceneBall, tick: number): number | null {
  if (ball.graceEndTick === null || tick >= ball.graceEndTick) return null;
  return Math.min(1, Math.max(0, (ball.graceEndTick - tick) / SPAWN_GRACE_TICKS));
}

/**
 * The frame around the panel: a rail on top and at the bottom, and the walls the ball bounces off on the sides. With
 * open sides there are no walls, so the panel is open to the background there.
 */
function frame(openSides: boolean): Shape[] {
  const { width, height } = SCENE_SIZE;
  // A light outer edge and a shaded inner edge give each piece some depth.
  const piece = (y: number, h: number): Shape[] => [
    { kind: 'rect', x: 0, y, w: width, h, fill: COLORS.wall },
    {
      kind: 'rect',
      x: 2,
      y: y + 2,
      w: width - 4,
      h: h - 4,
      stroke: { color: COLORS.wallLight, width: 3 },
    },
  ];
  if (openSides) return [...piece(0, FRAME), ...piece(height - FRAME, FRAME)];
  return [
    ...piece(0, height),
    {
      kind: 'rect',
      x: FRAME - 2,
      y: FRAME - 2,
      w: PANEL_SPACE.width + 4,
      h: PANEL_SPACE.height + 4,
      stroke: { color: COLORS.wallShade, width: 4 },
    },
  ];
}

/** With open sides the ball is lost past an end, so the panel's edges are marked as a danger. */
function openEdges(): Shape[] {
  const edge = (x: number): Shape => ({
    kind: 'polyline',
    points: [x, 0, x, PANEL_SPACE.height],
    stroke: { color: COLORS.openEdge, width: 6, dash: [24, 18] },
  });
  return [edge(3), edge(PANEL_SPACE.width - 3)];
}

/**
 * A hole with some depth: a raised rim lit from the top left, a dark well whose lower inner wall catches the light,
 * and its number in the middle, so players can tell each other which hole they mean.
 */
function well(panel: PanelSpec, index: number, palette: WellPalette, number: string): Shape[] {
  const [x, y] = panel.holes[index] ?? [0, 0];
  return wellAt(x, y, panel.holeRadius, palette, number);
}

/** A hole drawn at (x, y) in panel space. */
function wellAt(x: number, y: number, r: number, palette: WellPalette, number: string): Shape[] {
  const cy = flip(y);
  return [
    {
      kind: 'circle',
      x,
      y: cy,
      r: r + RIM,
      fill: {
        kind: 'radial',
        x0: x - r * 0.5,
        y0: cy - r * 0.7,
        r0: 0,
        x1: x,
        y1: cy,
        r1: r + RIM,
        stops: [
          [0, palette.rimLight],
          [1, palette.rimDark],
        ],
      },
    },
    {
      kind: 'circle',
      x,
      y: cy,
      r,
      fill: {
        kind: 'radial',
        x0: x,
        y0: cy - r * 0.35,
        r0: 0,
        x1: x,
        y1: cy,
        r1: r,
        stops: [
          [0, palette.deep],
          [0.55, palette.deep],
          [1, palette.wall],
        ],
      },
      stroke: { color: 'rgba(0,0,0,0.55)', width: 2 },
    },
    { kind: 'text', x, y: cy, text: number, size: Math.round(r * 0.85), color: palette.number },
  ];
}

/** The pulsing red ring around what took the lost ball, while the bar comes down. */
function lostRing(x: number, y: number, r: number, timeMs: number): Shape {
  const pulse = (Math.sin((timeMs / PULSE_MS) * Math.PI * 2) + 1) / 2;
  return {
    kind: 'circle',
    x,
    y: flip(y),
    r: r + RIM + 8 + pulse * 5,
    stroke: { color: COLORS.trap, width: 6 },
  };
}

/** The trap that took the lost ball: red, with a pulsing red ring, while the bar comes down. */
function trap(panel: PanelSpec, index: number, timeMs: number, number: string): Shape[] {
  const [x, y] = panel.holes[index] ?? [0, 0];
  return [lostRing(x, y, panel.holeRadius, timeMs), ...well(panel, index, WELLS.trap, number)];
}

/** A bomb: a hole with a hot rim and a round bomb with a lit fuse in it (GDD §6, "Obstacles"). */
function bomb(x: number, y: number, r: number, timeMs: number): Shape[] {
  const cy = flip(y);
  const body = r * 0.55;
  const flicker = (Math.sin((timeMs / 90) * Math.PI) + 1) / 2;
  const fuseEnd = { x: x + body * 0.95, y: cy - body * 1.25 };
  return [
    ...wellAt(x, y, r, WELLS.bomb, ''),
    { kind: 'circle', x, y: cy + body * 0.1, r: body, fill: COLORS.bombBody },
    {
      kind: 'circle',
      x: x - body * 0.35,
      y: cy - body * 0.25,
      r: body * 0.28,
      fill: COLORS.bombShine,
    },
    {
      kind: 'rect',
      x: x + body * 0.35,
      y: cy - body * 0.95,
      w: body * 0.45,
      h: body * 0.35,
      fill: COLORS.bombShine,
    },
    {
      kind: 'polyline',
      points: [x + body * 0.6, cy - body * 0.85, x + body * 0.9, cy - body, fuseEnd.x, fuseEnd.y],
      stroke: { color: COLORS.fuse, width: Math.max(2, r * 0.08) },
    },
    {
      kind: 'circle',
      x: fuseEnd.x,
      y: fuseEnd.y,
      r: r * (0.12 + flicker * 0.08),
      fill: COLORS.spark,
    },
  ];
}

/** A barrier: a raised vertical rail the ball bounces off (GDD §6, "Obstacles"). */
function barrier(x: number, bottom: number, top: number): Shape[] {
  const w = BARRIER_HALF * 2;
  const end = (y: number): Shape => ({
    kind: 'circle',
    x,
    y: flip(y),
    r: BARRIER_HALF,
    fill: COLORS.barrier,
  });
  return [
    {
      kind: 'rect',
      x: x - BARRIER_HALF + 3,
      y: flip(top),
      w,
      h: top - bottom,
      fill: 'rgba(0,0,0,0.35)',
    },
    end(bottom),
    end(top),
    { kind: 'rect', x: x - BARRIER_HALF, y: flip(top), w, h: top - bottom, fill: COLORS.barrier },
    {
      kind: 'rect',
      x: x - BARRIER_HALF + 2,
      y: flip(top),
      w: 4,
      h: top - bottom,
      fill: COLORS.barrierLight,
    },
    {
      kind: 'rect',
      x: x + BARRIER_HALF - 4,
      y: flip(top),
      w: 3,
      h: top - bottom,
      fill: COLORS.barrierShade,
    },
  ];
}

/** A moving hole's track: a dashed line between its ends, with a stop at each end. */
function moverTrack(y: number, left: number, right: number, r: number): Shape[] {
  const cy = flip(y);
  const stop = (x: number): Shape => ({
    kind: 'polyline',
    points: [x, cy - r * 0.8, x, cy + r * 0.8],
    stroke: { color: COLORS.moverTrack, width: 6 },
  });
  return [
    {
      kind: 'polyline',
      points: [left, cy, right, cy],
      stroke: { color: COLORS.moverTrack, width: 6, dash: [18, 12] },
    },
    stop(left - r - RIM),
    stop(right + r + RIM),
  ];
}

/** A scored target: closed by a green cap with a check, so the ball rolls over it (GDD §5). */
function scored(panel: PanelSpec, index: number): Shape[] {
  const [x, y] = panel.holes[index] ?? [0, 0];
  const r = panel.holeRadius;
  const cy = flip(y);
  const lit = (radius: number, light: string, dark: string): RadialFill => ({
    kind: 'radial',
    x0: x - r * 0.4,
    y0: cy - r * 0.5,
    r0: 0,
    x1: x,
    y1: cy,
    r1: radius,
    stops: [
      [0, light],
      [1, dark],
    ],
  });
  return [
    {
      kind: 'circle',
      x,
      y: cy,
      r: r + RIM,
      fill: lit(r + RIM, COLORS.scoredLight, COLORS.scoredDark),
    },
    { kind: 'circle', x, y: cy, r, fill: lit(r, COLORS.scored, COLORS.scoredDark) },
    {
      kind: 'polyline',
      points: [x - r * 0.45, cy, x - r * 0.1, cy + r * 0.35, x + r * 0.5, cy - r * 0.35],
      stroke: { color: COLORS.check, width: Math.max(4, r * 0.18) },
    },
  ];
}

function lit(
  panel: PanelSpec,
  index: number,
  timeMs: number,
  label: string,
  number: string,
): Shape[] {
  const [x, y] = panel.holes[index] ?? [0, 0];
  const r = panel.holeRadius;
  const cy = flip(y);
  const pulse = (Math.sin((timeMs / PULSE_MS) * Math.PI * 2) + 1) / 2;
  // The label goes above the hole, or below it when the hole is near the top.
  const above = y + r + LABEL_GAP + LABEL_SIZE < PANEL_SPACE.height;
  const labelY = above ? flip(y + r + LABEL_GAP) : flip(y - r - LABEL_GAP);
  return [
    {
      kind: 'circle',
      x,
      y: cy,
      r: r + RIM + 6 + pulse * 10,
      stroke: { color: COLORS.lit, width: 4 + pulse * 3 },
    },
    ...well(panel, index, WELLS.lit, number),
    { kind: 'text', x, y: labelY, text: label, size: LABEL_SIZE, color: COLORS.lit },
  ];
}

function bar(input: SceneInput): Shape[] {
  const { left, right } = input.bar;
  const color = input.atLimit ? COLORS.barAtLimit : COLORS.bar;
  // A triangle handle on each end, pointing into the panel, in its player's colour.
  const handle = (x: number, h: number, inward: number, fill: string): Shape => ({
    kind: 'polyline',
    points: [x, flip(h + HANDLE / 2), x + inward * HANDLE * 0.8, flip(h), x, flip(h - HANDLE / 2)],
    closed: true,
    fill,
    stroke: { color: COLORS.panel, width: 3 },
  });
  return [
    {
      kind: 'polyline',
      points: [0, flip(left), PANEL_SPACE.width, flip(right)],
      stroke: { color, width: BAR_THICKNESS },
    },
    handle(0, left, 1, SIDE_COLORS.left.fill),
    handle(PANEL_SPACE.width, right, -1, SIDE_COLORS.right.fill),
  ];
}

function ball(input: SceneInput, value: SceneBall): Shape[] {
  const cy = flip(value.y);
  const body = ballBody(value.x, cy, BALL_R);
  const left = graceLeft(value, input.tick);
  if (left === null) return body;
  // Protected (GDD §5): it blinks, and a ring closes on it as the protection runs out.
  const on = Math.floor(input.timeMs / BLINK_MS) % 2 === 0;
  return [
    {
      kind: 'circle',
      x: value.x,
      y: cy,
      r: BALL_R + 6 + left * BALL_R * 2.5,
      stroke: { color: COLORS.grace, width: 4 },
    },
    { kind: 'group', alpha: on ? 1 : 0.3, children: body },
  ];
}

const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeIn = (t: number) => t ** 2;

/** How far an effect is at `timeMs`, 0 to 1; `null` before it starts and once it is over. */
export function effectProgress(effect: SceneEffect, timeMs: number): number | null {
  const elapsed = timeMs - effect.startMs;
  const length = effectMs(effect);
  if (elapsed < 0 || elapsed >= length) return null;
  return elapsed / length;
}

function ballBody(x: number, cy: number, r: number): Shape[] {
  return [
    { kind: 'circle', x, y: cy, r, fill: COLORS.ball },
    { kind: 'circle', x: x + r * 0.22, y: cy + r * 0.22, r: r * 0.55, fill: COLORS.ballShade },
    { kind: 'circle', x: x - r * 0.28, y: cy - r * 0.28, r: r * 0.35, fill: COLORS.ball },
  ];
}

/**
 * The lost ball: it slides to the trap's centre and shrinks into it while a red ring bursts out of the trap, or it
 * drops out past the side it rolled off.
 */
function fall(panel: PanelSpec, effect: SceneEffect & { kind: 'fall' }, t: number): Shape[] {
  const { from, to } = effect;
  if (to === null) {
    const outward = from.x < PANEL_SPACE.width / 2 ? -1 : 1;
    const x = from.x + outward * 80 * t;
    const y = from.y - 500 * easeIn(t);
    return [{ kind: 'group', alpha: 1 - t, children: ballBody(x, flip(y), BALL_R) }];
  }
  const slide = easeOut(Math.min(1, t * 2));
  const x = from.x + (to.x - from.x) * slide;
  const y = from.y + (to.y - from.y) * slide;
  const r = BALL_R * (1 - easeIn(t) * 0.85);
  const shapes: Shape[] = [
    { kind: 'group', alpha: 1 - easeIn(t) * 0.7, children: ballBody(x, flip(y), r) },
    burst(to.x, to.y, panel.holeRadius, t, COLORS.trap),
  ];
  if (effect.blast) {
    // The bomb goes off: a flash and a wider, hotter ring.
    shapes.push(
      {
        kind: 'group',
        alpha: Math.max(0, 1 - t * 2.5),
        children: [
          {
            kind: 'circle',
            x: to.x,
            y: flip(to.y),
            r: panel.holeRadius * (1.2 + easeOut(t) * 1.5),
            fill: COLORS.spark,
          },
        ],
      },
      burst(to.x, to.y, panel.holeRadius * 1.6, t, COLORS.blast),
    );
  }
  return shapes;
}

/** A ring bursting out of a hole and fading, `t` from 0 to 1. */
function burst(x: number, y: number, r: number, t: number, color: string): Shape {
  return {
    kind: 'group',
    alpha: 1 - t,
    children: [
      {
        kind: 'circle',
        x,
        y: flip(y),
        r: r + easeOut(t) * r * 2.4,
        stroke: { color, width: 10 },
      },
    ],
  };
}

/**
 * A point: a green ring bursting out of the scored hole, and the text rising and fading above it; a point a bomb took:
 * the text alone, in red.
 */
function pop(
  panel: PanelSpec,
  effect: SceneEffect & { kind: 'score' | 'penalty' },
  t: number,
): Shape[] {
  const scored = effect.kind === 'score';
  const [x, y] = scored ? (panel.holes[effect.hole] ?? [0, 0]) : [effect.at.x, effect.at.y];
  const r = panel.holeRadius;
  const color = scored ? COLORS.pop : COLORS.penalty;
  const shapes: Shape[] = [];
  const ring = t / 0.45;
  if (scored && ring < 1) shapes.push(burst(x, y, r, ring, COLORS.pop));
  // It pops up quickly, then drifts and fades; near the top it goes down instead of off the panel.
  const rise = 70 + easeOut(t) * 90;
  const up = y + r + rise + POP_SIZE < PANEL_SPACE.height;
  const textY = up ? y + r + rise : y - r - rise;
  const grow = Math.min(1, t / 0.15);
  shapes.push({
    kind: 'group',
    alpha: t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4,
    children: [
      {
        kind: 'text',
        x,
        y: flip(textY),
        text: effect.text,
        size: Math.round(POP_SIZE * (0.6 + 0.4 * easeOut(grow))),
        color,
        outline: { color: COLORS.popOutline, width: 12 },
      },
    ],
  });
  return shapes;
}

export function buildScene(input: SceneInput): Scene {
  const { panel } = input;
  const shapes: Shape[] = [
    { kind: 'rect', x: 0, y: 0, w: PANEL_SPACE.width, h: PANEL_SPACE.height, fill: COLORS.panel },
  ];
  if (input.lowerBar) {
    shapes.push(
      {
        kind: 'rect',
        x: 0,
        y: flip(BOTTOM_ZONE),
        w: PANEL_SPACE.width,
        h: BOTTOM_ZONE,
        fill: COLORS.bottomZone,
      },
      {
        kind: 'polyline',
        points: [0, flip(BOTTOM_ZONE), PANEL_SPACE.width, flip(BOTTOM_ZONE)],
        stroke: { color: COLORS.bottomLine, width: 4, dash: [20, 14] },
      },
    );
  }
  if (input.openSides) shapes.push(...openEdges());
  const done = new Set(scoredHoles(panel, input.phase, input.target));
  const current = litHole(panel, input.phase, input.target);
  const lostCause = input.lowerBar ? input.lostCause : null;
  const lostAt = (cause: LossCause) => (lostCause === cause ? input.lostHole : null);
  const numberOf = (index: number) => input.holeNumbers[index] ?? '';
  const r = panel.holeRadius;
  for (const [y, left, right] of panel.movers ?? []) shapes.push(...moverTrack(y, left, right, r));
  panel.holes.forEach((_, index) => {
    if (done.has(index)) shapes.push(...scored(panel, index));
    else if (index === lostAt('hole')) {
      shapes.push(...trap(panel, index, input.timeMs, numberOf(index)));
    } else if (index !== current) shapes.push(...well(panel, index, WELLS.open, numberOf(index)));
  });
  (panel.bombs ?? []).forEach(([x, y], index) => {
    if (index === lostAt('bomb')) shapes.push(lostRing(x, y, r, input.timeMs));
    shapes.push(...bomb(x, y, r, input.timeMs));
  });
  (panel.movers ?? []).forEach((mover, index) => {
    const at = moverAt(mover, input.elapsedTicks, input.speed);
    if (index === lostAt('mover')) shapes.push(lostRing(at.x, at.y, r, input.timeMs));
    shapes.push(...wellAt(at.x, at.y, r, WELLS.mover, ''));
  });
  for (const [x, bottom, top] of panel.barriers ?? []) shapes.push(...barrier(x, bottom, top));
  if (current !== null) {
    shapes.push(...lit(panel, current, input.timeMs, input.targetLabel, numberOf(current)));
  }
  shapes.push(...bar(input));
  let falling = false;
  const effects: Shape[] = [];
  for (const effect of input.effects) {
    const t = effectProgress(effect, input.timeMs);
    if (t === null) continue;
    if (effect.kind === 'fall') {
      falling = true;
      shapes.push(...fall(panel, effect, t));
    } else {
      effects.push(...pop(panel, effect, t));
    }
  }
  // The falling ball stands for the lost one until a new ball can appear.
  if (input.ball && !falling) shapes.push(...ball(input, input.ball));
  shapes.push(...effects);
  return {
    width: SCENE_SIZE.width,
    height: SCENE_SIZE.height,
    background: COLORS.background,
    shapes: [
      ...frame(input.openSides),
      { kind: 'group', alpha: 1, dx: FRAME, dy: FRAME, children: shapes },
    ],
  };
}
