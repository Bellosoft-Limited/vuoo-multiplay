// The bar and the ball, one fixed 60 Hz step (GDD §5). Pure: no clock, timers or randomness, so the same levels on
// the same panel always give the same match. Units are virtual pixels of the panel space (`y` up from the bottom).
import { LEVEL_MAX, PANEL_SPACE, TICKS_PER_SECOND } from '../contracts.js';
import type { MoverTuple, PanelSpec } from './panel.js';

/** Seconds per step. */
export const STEP_DT = 1 / TICKS_PER_SECOND;

/** Lowest height of an end of the bar. */
export const BAR_MIN = 60;
/** Highest height of an end of the bar. */
export const BAR_MAX = 1140;
/** Slowest an end moves towards the height its player asks for, at `speed` 1: the floor under `catchUpStep`. */
export const BAR_SPEED = 800;
/**
 * Steps between two levels from a phone (its 100 ms minimum gap at 60 Hz): a new level is spread over them, so the
 * bar keeps moving until the next one arrives instead of jumping and waiting (GDD §5).
 */
export const INPUT_TICKS = 6;
/** Largest difference between the heights of the two ends (about 42% of the panel height, about 27°). */
export const MAX_TILT = 500;
export const BAR_THICKNESS = 12;
export const BALL_R = 18;
/** The ball's acceleration along the bar is `G × speed × sin θ`. */
export const G = 900;
/** Linear damping of the ball's speed, per second. */
export const FRICTION = 0.6;
/** Fastest the ball rolls: 15 px per step, less than the smallest hole, so it cannot skip one. */
export const V_MAX = 900;
/** Share of its speed the ball keeps when it bounces off a wall. */
export const WALL_RESTITUTION = 0.3;
/** Half the width of a barrier. */
export const BARRIER_HALF = 8;
/** Share of its speed the ball keeps when it bounces off a barrier. */
export const BARRIER_RESTITUTION = 0.4;
/** How fast a moving hole slides along its track, at `speed` 1. */
export const MOVER_SPEED = 150;
/** Both ends at or below this height count as "down": a lost ball waits for it. */
export const BOTTOM_ZONE = 120;
/** How long both ends stay down before a new ball appears after a loss. */
export const SPAWN_DELAY_TICKS = Math.round(0.5 * TICKS_PER_SECOND);
/** How long a ball that appears over a hole is protected from it. */
export const SPAWN_GRACE_TICKS = 3 * TICKS_PER_SECOND;

/** Distance from the bar's centre line to the ball's centre. */
const BALL_LIFT = BALL_R + BAR_THICKNESS / 2;
/** Tolerance for "at the tilt limit" after floating-point pull-backs. */
const LIMIT_EPSILON = 0.5;

/** Heights of the two ends; the left end is at `x = 0`, the right one at `x = PANEL_SPACE.width`. */
export interface Bar {
  left: number;
  right: number;
}

export interface BarStep extends Bar {
  /** The ends are as far apart as `MAX_TILT` allows. */
  atLimit: boolean;
}

/** Something the ball can fall into: a hole, a bomb or a moving hole, by its index in its list of the panel. */
export interface PitRef {
  kind: 'hole' | 'bomb' | 'mover';
  index: number;
}

/** The ball on the bar. */
export interface Ball {
  /** Horizontal position of the point where it touches the bar. */
  x: number;
  /** Speed along the bar, positive to the right. */
  v: number;
  /** The hole or bomb the ball appeared over and does not fall into yet; `null` once it is an ordinary ball. */
  protectedPit: PitRef | null;
  /** Steps of protection left while `protectedPit` is set. */
  graceTicks: number;
}

export interface Point {
  x: number;
  y: number;
}

/** What happened to the ball in a step. */
export type BallOutcome = { kind: 'rolling' } | { kind: 'fell'; pit: PitRef } | { kind: 'offSide' };

/** The bar at the bottom, level. */
export function bottomBar(): Bar {
  return { left: BAR_MIN, right: BAR_MIN };
}

/** Height a level asks for. */
export function heightForLevel(level: number): number {
  const clamped = Math.min(LEVEL_MAX, Math.max(0, level));
  return BAR_MIN + (clamped / LEVEL_MAX) * (BAR_MAX - BAR_MIN);
}

/** Level of a height: the inverse of `heightForLevel`, for screens that show where an end really is. */
export function levelForHeight(height: number): number {
  return Math.round(((height - BAR_MIN) / (BAR_MAX - BAR_MIN)) * LEVEL_MAX);
}

export function isBarDown(bar: Bar): boolean {
  return bar.left <= BOTTOM_ZONE && bar.right <= BOTTOM_ZONE;
}

/** Distance per step that brings an end from `height` to `target` when the phone's next level is due. */
export function catchUpStep(height: number, target: number): number {
  return Math.abs(target - height) / INPUT_TICKS;
}

function moveToward(from: number, to: number, maxStep: number): number {
  if (Math.abs(to - from) <= maxStep) return to;
  return from + Math.sign(to - from) * maxStep;
}

/**
 * Moves each end towards the height its player asks for, by the larger of the bar speed and its `catchUp` step (see
 * `catchUpStep`), then enforces the tilt limit: every end that moved away from the other is pulled back, by equal
 * shares when both did, until the ends are exactly `MAX_TILT` apart. An end that moved towards the other is never
 * pulled back, so no player drags the other's end.
 */
export function stepBar(
  bar: Bar,
  target: Bar,
  speed: number,
  catchUp: Bar = { left: 0, right: 0 },
): BarStep {
  const maxStep = BAR_SPEED * speed * STEP_DT;
  const left = moveToward(bar.left, target.left, Math.max(maxStep, catchUp.left));
  const right = moveToward(bar.right, target.right, Math.max(maxStep, catchUp.right));
  const diff = right - left;
  const excess = Math.abs(diff) - MAX_TILT;
  if (excess <= 0) {
    return { left, right, atLimit: Math.abs(diff) >= MAX_TILT - LIMIT_EPSILON };
  }
  // With the right end higher (sign +1), the left end moves away by going down and the right one by going up.
  const sign = Math.sign(diff);
  const dLeft = left - bar.left;
  const dRight = right - bar.right;
  const leftAway = -dLeft * sign > 0;
  const rightAway = dRight * sign > 0;
  let pullLeft = 0;
  let pullRight = 0;
  if (leftAway && rightAway) {
    pullLeft = Math.min(Math.abs(dLeft), excess / 2);
    pullRight = Math.min(Math.abs(dRight), excess - pullLeft);
    pullLeft = excess - pullRight;
  } else if (leftAway) {
    pullLeft = excess;
  } else {
    pullRight = excess;
  }
  return {
    left: left + sign * pullLeft,
    right: right - sign * pullRight,
    atLimit: true,
  };
}

/** Angle of the bar: positive when the right end is higher. */
export function barAngle(bar: Bar): number {
  return Math.atan2(bar.right - bar.left, PANEL_SPACE.width);
}

/** Height of the bar's centre line at `x`. */
export function barHeightAt(bar: Bar, x: number): number {
  return bar.left + ((bar.right - bar.left) * x) / PANEL_SPACE.width;
}

/** Centre of a ball touching the bar at `x`: raised from the bar along its normal. */
export function ballCentre(bar: Bar, x: number): Point {
  const angle = barAngle(bar);
  return {
    x: x - Math.sin(angle) * BALL_LIFT,
    y: barHeightAt(bar, x) + Math.cos(angle) * BALL_LIFT,
  };
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Where a moving hole is after `elapsedTicks` of play: it starts at the left end of its track and slides back and
 * forth at `MOVER_SPEED × speed`. Time is match time, so it stands still in the lobby and while paused.
 */
export function moverAt(mover: MoverTuple, elapsedTicks: number, speed: number): Point {
  const [y, left, right] = mover;
  const travel = right - left;
  if (travel <= 0) return { x: left, y };
  const along = (MOVER_SPEED * speed * elapsedTicks * STEP_DT) % (2 * travel);
  return { x: left + (along <= travel ? along : 2 * travel - along), y };
}

/** Centre of a hole, a bomb or a moving hole. */
export function pitCentre(
  panel: PanelSpec,
  pit: PitRef,
  elapsedTicks: number,
  speed: number,
): Point {
  if (pit.kind === 'mover') {
    const mover = panel.movers?.[pit.index];
    return mover ? moverAt(mover, elapsedTicks, speed) : { x: Number.NaN, y: Number.NaN };
  }
  const [x, y] = (pit.kind === 'hole' ? panel.holes : (panel.bombs ?? []))[pit.index] ?? [
    Number.NaN,
    Number.NaN,
  ];
  return { x, y };
}

const samePit = (a: PitRef | null, b: PitRef) =>
  a !== null && a.kind === b.kind && a.index === b.index;

/** Every pit of the panel, holes first, then bombs and moving holes. */
function pitsOf(panel: PanelSpec): PitRef[] {
  return [
    ...panel.holes.map((_, index): PitRef => ({ kind: 'hole', index })),
    ...(panel.bombs ?? []).map((_, index): PitRef => ({ kind: 'bomb', index })),
    ...(panel.movers ?? []).map((_, index): PitRef => ({ kind: 'mover', index })),
  ];
}

/** Where along the segment `from → to` (0..1) it first comes within `radius` of `centre`; `null` if it never does. */
export function segmentEntry(from: Point, to: Point, centre: Point, radius: number): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const fx = from.x - centre.x;
  const fy = from.y - centre.y;
  const c = fx * fx + fy * fy - radius * radius;
  if (c <= 0) return 0;
  const a = dx * dx + dy * dy;
  if (a === 0) return null;
  const b = 2 * (fx * dx + fy * dy);
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return null;
  const t = (-b - Math.sqrt(discriminant)) / (2 * a);
  return t >= 0 && t <= 1 ? t : null;
}

/**
 * The open hole or bomb whose opening contains `point`, if any (they never overlap, so there is at most one).
 * `closed` holes are skipped. Moving holes never reach where a ball appears, so they are not looked at.
 */
export function pitUnder(
  panel: PanelSpec,
  point: Point,
  closed: readonly number[] = [],
): PitRef | null {
  for (const pit of pitsOf(panel)) {
    if (pit.kind === 'mover') continue;
    if (pit.kind === 'hole' && closed.includes(pit.index)) continue;
    if (distance(point, pitCentre(panel, pit, 0, 1)) <= panel.holeRadius) return pit;
  }
  return null;
}

/**
 * A new ball on the bar at `x` (the centre by default), protected from the open hole or bomb it appears over, if any
 * (GDD §5, "Spawn protection").
 */
export function spawnBall(
  panel: PanelSpec,
  bar: Bar,
  x: number = PANEL_SPACE.width / 2,
  closed: readonly number[] = [],
): Ball {
  const protectedPit = pitUnder(panel, ballCentre(bar, x), closed);
  return { x, v: 0, protectedPit, graceTicks: protectedPit === null ? 0 : SPAWN_GRACE_TICKS };
}

export interface BallStepSettings {
  panel: PanelSpec;
  speed: number;
  openSides: boolean;
  /** Holes the ball rolls over without falling in: the targets already scored (GDD §5). */
  closed: readonly number[];
  /** Match time after this step, in ticks: where the moving holes are. */
  elapsedTicks: number;
}

/**
 * A ball whose centre comes within reach of a barrier is pushed back to the side it came from (to the nearer side
 * when the bar carried it in from above or below), and bounces when it was rolling into it. Mutates `ball`.
 */
function bounceOffBarriers(ball: Ball, panel: PanelSpec, bar: Bar, fromX: number): void {
  const reach = BALL_R + BARRIER_HALF;
  for (const [bx, bottom, top] of panel.barriers ?? []) {
    const centre = ballCentre(bar, ball.x);
    const dy = centre.y - Math.min(top, Math.max(bottom, centre.y));
    if (Math.abs(dy) >= reach || Math.abs(centre.x - bx) >= Math.sqrt(reach * reach - dy * dy)) {
      continue;
    }
    const side = fromX < bx || (fromX === bx && ball.v > 0) ? -1 : 1;
    const clear = bx + side * Math.sqrt(reach * reach - dy * dy);
    ball.x += clear - centre.x;
    if (ball.v * side < 0) ball.v = -ball.v * BARRIER_RESTITUTION;
  }
}

/**
 * Rolls the ball one step on the bar as it moves from `before` to `after`, bounces it off the barriers and the walls,
 * then checks the pits along the path its centre took: rolling and being carried by the bar alike, so a fast ball
 * cannot skip a hole. Mutates `ball`.
 */
export function stepBall(
  ball: Ball,
  before: Bar,
  after: Bar,
  settings: BallStepSettings,
): BallOutcome {
  const { panel, speed, openSides, closed, elapsedTicks } = settings;
  const from = ballCentre(before, ball.x);
  const angle = barAngle(after);
  const acceleration = -G * speed * Math.sin(angle) - FRICTION * ball.v;
  ball.v = Math.min(V_MAX, Math.max(-V_MAX, ball.v + acceleration * STEP_DT));
  ball.x += ball.v * Math.cos(angle) * STEP_DT;

  bounceOffBarriers(ball, panel, after, from.x);

  if (openSides) {
    if (ball.x < 0 || ball.x > PANEL_SPACE.width) return { kind: 'offSide' };
  } else if (ball.x < BALL_R) {
    ball.x = BALL_R;
    if (ball.v < 0) ball.v = -ball.v * WALL_RESTITUTION;
  } else if (ball.x > PANEL_SPACE.width - BALL_R) {
    ball.x = PANEL_SPACE.width - BALL_R;
    if (ball.v > 0) ball.v = -ball.v * WALL_RESTITUTION;
  }

  const to = ballCentre(after, ball.x);
  let first: { pit: PitRef; t: number } | null = null;
  for (const pit of pitsOf(panel)) {
    if (samePit(ball.protectedPit, pit)) continue;
    if (pit.kind === 'hole' && closed.includes(pit.index)) continue;
    const centre = pitCentre(panel, pit, elapsedTicks, speed);
    const t = segmentEntry(from, to, centre, panel.holeRadius);
    if (t !== null && (first === null || t < first.t)) first = { pit, t };
  }
  if (first) return { kind: 'fell', pit: first.pit };

  const guarded = ball.protectedPit;
  if (guarded !== null) {
    if (distance(to, pitCentre(panel, guarded, elapsedTicks, speed)) > panel.holeRadius) {
      ball.protectedPit = null;
      ball.graceTicks = 0;
    } else {
      ball.graceTicks -= 1;
      if (ball.graceTicks <= 0) return { kind: 'fell', pit: guarded };
    }
  }
  return { kind: 'rolling' };
}
