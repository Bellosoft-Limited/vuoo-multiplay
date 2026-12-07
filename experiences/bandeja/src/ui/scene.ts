// The panel as shapes (GDD §7, "Big screen"): pure, so it is unit-tested without a canvas. It turns the panel, the
// interpolated bar and ball and the match progress into a `Scene` in the 1000 × 1200 panel space, flipped so `y`
// grows downwards as on a canvas. A renderer only turns the shapes into pixels. Texts arrive already translated.
import { PANEL_SPACE, type MatchPhase } from '../contracts.js';
import type { PanelSpec } from '../rules/panel.js';
import {
  BALL_R,
  BAR_THICKNESS,
  BOTTOM_ZONE,
  SPAWN_GRACE_TICKS,
  type Bar,
} from '../rules/physics.js';
import { SIDE_COLORS } from './sides.js';

export interface Stroke {
  readonly color: string;
  readonly width: number;
  readonly dash?: readonly number[];
}

export interface CircleShape {
  readonly kind: 'circle';
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly fill?: string;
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
}

export interface GroupShape {
  readonly kind: 'group';
  readonly alpha: number;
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
  openEdge: '#ff5a5f',
  hole: '#04060c',
  holeRim: '#2b3550',
  holeNumber: '#8b98b8',
  lit: '#ffd166',
  litFill: '#3d3212',
  scored: '#2bb673',
  check: '#ffffff',
  bar: '#e9eef5',
  barAtLimit: '#ff5a5f',
  ball: '#f7f9fc',
  ballShade: '#c9d2e3',
  grace: '#7cc4ff',
  bottomZone: 'rgba(255,209,102,0.2)',
  bottomLine: '#ffd166',
} as const;

/** One pulse of the lit target's ring. */
export const PULSE_MS = 1000;
/** Half a blink of a protected ball. */
export const BLINK_MS = 160;
const LABEL_GAP = 36;
const LABEL_SIZE = 34;
/** Size of the triangle handle at each end of the bar. */
const HANDLE = 44;

export interface SceneBall {
  /** Centre, in panel space (`y` up). */
  readonly x: number;
  readonly y: number;
  readonly graceEndTick: number | null;
}

export interface SceneInput {
  readonly panel: PanelSpec;
  readonly openSides: boolean;
  readonly phase: MatchPhase;
  readonly bar: Bar;
  readonly atLimit: boolean;
  readonly ball: SceneBall | null;
  /** Simulation tick being drawn (fractional). */
  readonly tick: number;
  /** Index of the lit target in `panel.targets`. */
  readonly target: number;
  readonly score: number;
  readonly lowerBar: boolean;
  /** Local time, for the pulse and the blink. */
  readonly timeMs: number;
  /** "Target" over the lit target, already translated. */
  readonly targetLabel: string;
  /** The number written in each hole, by index, already formatted for the locale. */
  readonly holeNumbers: readonly string[];
}

/** Canvas `y` of a panel height. */
const flip = (y: number) => PANEL_SPACE.height - y;

/** Holes already scored, in the order they were. */
export function scoredHoles(panel: PanelSpec, phase: MatchPhase, score: number): number[] {
  if (phase === 'lobby' || phase === 'countdown') return [];
  return panel.targets.slice(0, score).filter((hole) => hole < panel.holes.length);
}

/** The hole of the lit target; `null` before "go", after the match and once every target is scored. */
export function litHole(
  panel: PanelSpec,
  phase: MatchPhase,
  target: number,
  score: number,
): number | null {
  if (phase !== 'playing' && phase !== 'paused') return null;
  if (score >= panel.targets.length) return null;
  return panel.targets[target] ?? null;
}

/** How much of a protected ball's protection is left, 1 at its spawn to 0; `null` for an ordinary ball. */
export function graceLeft(ball: SceneBall, tick: number): number | null {
  if (ball.graceEndTick === null || tick >= ball.graceEndTick) return null;
  return Math.min(1, Math.max(0, (ball.graceEndTick - tick) / SPAWN_GRACE_TICKS));
}

function sides(openSides: boolean): Shape[] {
  if (!openSides) {
    return [
      { kind: 'rect', x: 0, y: 0, w: 8, h: PANEL_SPACE.height, fill: COLORS.wall },
      {
        kind: 'rect',
        x: PANEL_SPACE.width - 8,
        y: 0,
        w: 8,
        h: PANEL_SPACE.height,
        fill: COLORS.wall,
      },
    ];
  }
  // Open sides: the ball is lost past an end, so the edges are marked as a danger.
  const edge = (x: number): Shape => ({
    kind: 'polyline',
    points: [x, 0, x, PANEL_SPACE.height],
    stroke: { color: COLORS.openEdge, width: 6, dash: [24, 18] },
  });
  return [edge(3), edge(PANEL_SPACE.width - 3)];
}

/** The hole's number, so players can tell each other which hole they mean. */
function holeNumber(panel: PanelSpec, index: number, text: string, color: string): Shape {
  const [x, y] = panel.holes[index] ?? [0, 0];
  return { kind: 'text', x, y: flip(y), text, size: Math.round(panel.holeRadius * 0.9), color };
}

function hole(panel: PanelSpec, index: number, number: string): Shape[] {
  const [x, y] = panel.holes[index] ?? [0, 0];
  return [
    {
      kind: 'circle',
      x,
      y: flip(y),
      r: panel.holeRadius,
      fill: COLORS.hole,
      stroke: { color: COLORS.holeRim, width: 4 },
    },
    holeNumber(panel, index, number, COLORS.holeNumber),
  ];
}

/** A scored target: closed, the ball rolls over it (GDD §5). */
function scored(panel: PanelSpec, index: number): Shape[] {
  const [x, y] = panel.holes[index] ?? [0, 0];
  const r = panel.holeRadius;
  const cy = flip(y);
  return [
    { kind: 'circle', x, y: cy, r, fill: COLORS.scored },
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
      r: r + 10 + pulse * 10,
      stroke: { color: COLORS.lit, width: 4 + pulse * 3 },
    },
    {
      kind: 'circle',
      x,
      y: cy,
      r,
      fill: COLORS.litFill,
      stroke: { color: COLORS.lit, width: 6 },
    },
    holeNumber(panel, index, number, COLORS.lit),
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
  const body: Shape[] = [
    { kind: 'circle', x: value.x, y: cy, r: BALL_R, fill: COLORS.ball },
    { kind: 'circle', x: value.x + 4, y: cy + 4, r: BALL_R * 0.55, fill: COLORS.ballShade },
    { kind: 'circle', x: value.x - 5, y: cy - 5, r: BALL_R * 0.35, fill: COLORS.ball },
  ];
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
  shapes.push(...sides(input.openSides));
  const done = new Set(scoredHoles(panel, input.phase, input.score));
  const current = litHole(panel, input.phase, input.target, input.score);
  const numberOf = (index: number) => input.holeNumbers[index] ?? '';
  panel.holes.forEach((_, index) => {
    if (done.has(index)) shapes.push(...scored(panel, index));
    else if (index !== current) shapes.push(...hole(panel, index, numberOf(index)));
  });
  if (current !== null) {
    shapes.push(...lit(panel, current, input.timeMs, input.targetLabel, numberOf(current)));
  }
  shapes.push(...bar(input));
  if (input.ball) shapes.push(...ball(input, input.ball));
  return {
    width: PANEL_SPACE.width,
    height: PANEL_SPACE.height,
    background: COLORS.background,
    shapes,
  };
}
