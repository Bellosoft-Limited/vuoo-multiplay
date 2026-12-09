// One car, one fixed 60 Hz step (GDD §5). Pure: no clock, timers or randomness, so the same throttle levels on the
// same track always give the same race. A car is its distance `s` along the centre line; lanes are only drawn
// offsets, so every lane has the same length and the same curve limits.
import { THROTTLE_MAX, TICKS_PER_SECOND } from '../contracts.js';
import { curvatureAt, type TrackGeometry } from './track.js';

/** Seconds per step. */
export const STEP_DT = 1 / TICKS_PER_SECOND;

/** Top speed at full throttle, in virtual pixels per second. */
export const V_MAX = 600;
/** Speed gained per second while below the target speed. */
export const ACCEL = 500;
/** Speed lost per second with the throttle released (level 0). */
export const BRAKE = 1200;
/** Speed lost per second while above a non-zero target speed (lifting part of the throttle). */
export const COAST = 300;
/** Above this fraction of the curve limit the car shows the warning tell (wobble, tyre marks). */
export const WARN_RATIO = 0.85;

/**
 * Radius, in virtual pixels, of about the tightest curve of the built-in tracks at 5 lanes (the track validation
 * keeps every radius above half the 5-lane track width plus a margin, about 63 px + margin).
 */
export const REFERENCE_RADIUS = 80;
/** Fraction of `V_MAX` a car can carry through a curve of `REFERENCE_RADIUS` at difficulty 1. */
export const REFERENCE_SPEED_RATIO = 0.75;
/**
 * Lateral grip: `limit = sqrt(GRIP / κ)`. Chosen so a curve of `REFERENCE_RADIUS` allows `REFERENCE_SPEED_RATIO` of
 * `V_MAX` (450 px/s): GRIP = 450² / 80 ≈ 2531 px/s². Any bend wider than about 142 px is then flat out, so at the
 * default only hairpins need a lift: the game is fast. The room's difficulty makes it stricter (1.5 ≈ 50%,
 * 2 ≈ 38% of `V_MAX` in the tightest bends).
 */
export const GRIP = (REFERENCE_SPEED_RATIO * V_MAX) ** 2 / REFERENCE_RADIUS;

/** Simulation state of one car. */
export interface CarPhysics {
  /** Distance along the centre line since "go", laps included. */
  s: number;
  /** Speed in virtual pixels per second. */
  v: number;
  /** Deslotted and serving the penalty. */
  off: boolean;
  /** Steps of penalty left while `off`. */
  penaltyTicks: number;
  /** On the track above `WARN_RATIO` of the curve limit at the last step. */
  warn: boolean;
}

export interface StepInput {
  /** Throttle level, 0..`THROTTLE_MAX`. Ignored while the car is off the track. */
  level: number;
  /** Configuration `difficulty`: above 1 lowers every curve limit. */
  difficulty: number;
  /** Penalty, in steps, for a deslot. */
  penaltyTicks: number;
  /**
   * `false` for a car that cannot leave the slot in a curve: one that no longer races (finished or did not finish,
   * it only slows down) or a deslot-immune one (a boost, GDD §13). Such a car shows no warning tell either.
   */
  canDeslot: boolean;
}

export interface StepOutcome {
  /** The car left the slot in this step. */
  deslotted: boolean;
  /** The penalty ended in this step: the car is back in the slot at the same `s`, stopped. */
  returned: boolean;
  /** Lap lines crossed in this step (0 or 1 at any sane speed). */
  lapsCrossed: number;
}

/** A car on the start line, stopped. */
export function createCarPhysics(): CarPhysics {
  return { s: 0, v: 0, off: false, penaltyTicks: 0, warn: false };
}

/** Speed the throttle level asks for. */
export function targetSpeed(level: number): number {
  const clamped = Math.min(THROTTLE_MAX, Math.max(0, level));
  return (V_MAX * clamped) / THROTTLE_MAX;
}

/** Curve speed limit for a curvature (1 / radius); `Infinity` on a straight. Ignores `V_MAX`. */
export function curveLimit(curvature: number, difficulty: number): number {
  if (curvature <= 0) return Infinity;
  return Math.sqrt(GRIP / curvature) / difficulty;
}

/**
 * Curvature (1 / radius) above which a car can leave the slot at `difficulty`: where the curve limit drops below
 * `V_MAX`. A car never goes faster than `V_MAX`, so a gentler stretch is flat out.
 */
export function deslotCurvature(difficulty: number): number {
  return GRIP / (difficulty * difficulty * V_MAX * V_MAX);
}

/** GDD §5: `limit(s) = min(vMax, sqrt(GRIP / κ(s)) / difficulty)`. */
export function speedLimit(curvature: number, difficulty: number): number {
  return Math.min(V_MAX, curveLimit(curvature, difficulty));
}

/** Laps completed at distance `s`: every multiple of the track length is a lap line. */
export function lapOf(s: number, length: number): number {
  return Math.floor(s / length);
}

/** Simulation time to milliseconds: steps × 1000 / 60, rounded. */
export function ticksToMs(ticks: number): number {
  return Math.round((ticks * 1000) / TICKS_PER_SECOND);
}

/** Milliseconds to whole steps, rounded. */
export function msToTicks(ms: number): number {
  return Math.round((ms * TICKS_PER_SECOND) / 1000);
}

/** Throws the car off the slot: stopped, serving `penaltyTicks` (none at 0, so it is back at once). */
export function deslotCar(car: CarPhysics, penaltyTicks: number): void {
  // Flies off along the tangent; it comes back at this same `s`, stopped, after the penalty.
  car.v = 0;
  car.warn = false;
  car.penaltyTicks = penaltyTicks;
  car.off = penaltyTicks > 0;
}

/** Advances one car by one step, in place. */
export function stepCar(car: CarPhysics, track: TrackGeometry, input: StepInput): StepOutcome {
  if (car.off) {
    car.penaltyTicks = Math.max(0, car.penaltyTicks - 1);
    if (car.penaltyTicks > 0) return { deslotted: false, returned: false, lapsCrossed: 0 };
    car.off = false;
    car.v = 0;
    return { deslotted: false, returned: true, lapsCrossed: 0 };
  }

  const target = targetSpeed(input.level);
  if (car.v < target) car.v = Math.min(target, car.v + ACCEL * STEP_DT);
  else if (car.v > target)
    car.v = Math.max(target, car.v - (input.level <= 0 ? BRAKE : COAST) * STEP_DT);

  const before = lapOf(car.s, track.length);
  car.s += car.v * STEP_DT;
  const lapsCrossed = lapOf(car.s, track.length) - before;

  const limit = curveLimit(curvatureAt(track, car.s), input.difficulty);
  if (input.canDeslot && car.v > Math.min(V_MAX, limit)) {
    deslotCar(car, input.penaltyTicks);
    return { deslotted: true, returned: false, lapsCrossed };
  }
  car.warn = input.canDeslot && car.v > WARN_RATIO * limit;
  return { deslotted: false, returned: false, lapsCrossed };
}
