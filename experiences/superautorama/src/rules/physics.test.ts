import { describe, expect, it } from 'vitest';

import { THROTTLE_MAX } from '../contracts.js';
import {
  ACCEL,
  BRAKE,
  COAST,
  createCarPhysics,
  curveLimit,
  GRIP,
  lapOf,
  msToTicks,
  REFERENCE_RADIUS,
  speedLimit,
  STEP_DT,
  stepCar,
  targetSpeed,
  ticksToMs,
  V_MAX,
  WARN_RATIO,
  type CarPhysics,
  type StepInput,
} from './physics.js';
import { buildTrack, curvatureAt, type TrackGeometry } from './track.js';

/** A circle of control points: its curvature is about 1 / radius everywhere. */
function circle(radius: number): TrackGeometry {
  const points: [number, number][] = [];
  for (let i = 0; i < 24; i += 1) {
    const angle = (i / 24) * 2 * Math.PI;
    points.push([800 + radius * Math.cos(angle), 450 + radius * Math.sin(angle)]);
  }
  return buildTrack({ points }, 1);
}

const input = (level: number, extra: Partial<StepInput> = {}): StepInput => ({
  level,
  difficulty: 1,
  penaltyTicks: 120,
  canDeslot: true,
  ...extra,
});

function run(car: CarPhysics, track: TrackGeometry, steps: number, step: StepInput) {
  let deslots = 0;
  let laps = 0;
  for (let i = 0; i < steps; i += 1) {
    const outcome = stepCar(car, track, step);
    if (outcome.deslotted) deslots += 1;
    laps += outcome.lapsCrossed;
  }
  return { deslots, laps };
}

describe('speed', () => {
  it('maps the throttle level linearly onto vMax', () => {
    expect(targetSpeed(0)).toBe(0);
    expect(targetSpeed(THROTTLE_MAX / 2)).toBe(V_MAX / 2);
    expect(targetSpeed(THROTTLE_MAX)).toBe(V_MAX);
  });

  it('accelerates towards the target, coasts down to a lower one and brakes with no throttle', () => {
    const straight = circle(4000);
    const car = createCarPhysics();
    stepCar(car, straight, input(THROTTLE_MAX));
    expect(car.v).toBeCloseTo(ACCEL * STEP_DT);
    run(car, straight, 120, input(THROTTLE_MAX));
    expect(car.v).toBe(V_MAX);

    stepCar(car, straight, input(THROTTLE_MAX / 2));
    expect(car.v).toBeCloseTo(V_MAX - COAST * STEP_DT);
    stepCar(car, straight, input(0));
    expect(car.v).toBeCloseTo(V_MAX - COAST * STEP_DT - BRAKE * STEP_DT);
    run(car, straight, 60, input(0));
    expect(car.v).toBe(0);
  });

  it('moves the car by v × dt along the centre line', () => {
    const track = circle(4000);
    const car = createCarPhysics();
    car.v = 300;
    const before = car.s;
    stepCar(car, track, input(THROTTLE_MAX / 2));
    expect(car.s - before).toBeCloseTo(300 * STEP_DT);
  });
});

describe('curve limit', () => {
  it('lets the reference curve carry 75% of vMax at difficulty 1', () => {
    expect(Math.sqrt(GRIP * REFERENCE_RADIUS)).toBeCloseTo(0.75 * V_MAX);
    expect(speedLimit(1 / REFERENCE_RADIUS, 1)).toBeCloseTo(450);
  });

  it('is vMax on a straight and in wide bends, and scales with 1 / difficulty', () => {
    expect(speedLimit(0, 1)).toBe(V_MAX);
    expect(curveLimit(0, 1)).toBe(Infinity);
    expect(speedLimit(1 / 5000, 1)).toBe(V_MAX);
    expect(speedLimit(1 / 80, 2)).toBeCloseTo(speedLimit(1 / 80, 1) / 2);
    expect(speedLimit(1 / 80, 0.5)).toBeCloseTo(Math.min(V_MAX, speedLimit(1 / 80, 1) * 2));
  });
});

describe('deslot', () => {
  const track = circle(80);
  const limit = speedLimit(curvatureAt(track, 0), 1);

  it('never deslots below the curve limit and counts laps on the centre line', () => {
    const level = Math.floor((limit / V_MAX) * THROTTLE_MAX);
    const car = createCarPhysics();
    const { deslots, laps } = run(car, track, 60 * 20, input(level));
    expect(deslots).toBe(0);
    expect(laps).toBe(lapOf(car.s, track.length));
    expect(laps).toBeGreaterThan(2);
  });

  it('throws the car off as soon as v exceeds the limit, after the warning tell', () => {
    const car = createCarPhysics();
    let warned = false;
    let outcome = stepCar(car, track, input(THROTTLE_MAX));
    while (!outcome.deslotted) {
      warned ||= car.warn;
      if (car.warn) expect(car.v).toBeGreaterThan(WARN_RATIO * limit * 0.98);
      outcome = stepCar(car, track, input(THROTTLE_MAX));
    }
    expect(warned).toBe(true);
    expect(car).toMatchObject({ off: true, v: 0, penaltyTicks: 120, warn: false });
  });

  it('serves the penalty ignoring the throttle, then returns at the same s stopped', () => {
    const car = createCarPhysics();
    while (!stepCar(car, track, input(THROTTLE_MAX)).deslotted);
    const s = car.s;
    const { deslots } = run(car, track, 119, input(THROTTLE_MAX));
    expect(deslots).toBe(0);
    expect(car).toMatchObject({ off: true, s, v: 0, penaltyTicks: 1 });
    expect(stepCar(car, track, input(THROTTLE_MAX)).returned).toBe(true);
    expect(car).toMatchObject({ off: false, s, v: 0 });
    stepCar(car, track, input(THROTTLE_MAX));
    expect(car.v).toBeGreaterThan(0);
  });

  it('with no penalty the car is back in the slot at once, stopped', () => {
    const car = createCarPhysics();
    while (!stepCar(car, track, input(THROTTLE_MAX, { penaltyTicks: 0 })).deslotted);
    expect(car).toMatchObject({ off: false, v: 0 });
  });

  it('a higher difficulty deslots earlier; a car that no longer races never deslots', () => {
    const easy = createCarPhysics();
    const hard = createCarPhysics();
    let easySteps = 0;
    let hardSteps = 0;
    while (!stepCar(easy, track, input(THROTTLE_MAX)).deslotted) easySteps += 1;
    while (!stepCar(hard, track, input(THROTTLE_MAX, { difficulty: 1.5 })).deslotted)
      hardSteps += 1;
    expect(hardSteps).toBeLessThan(easySteps);

    const done = createCarPhysics();
    done.v = V_MAX;
    const { deslots } = run(done, track, 60, input(THROTTLE_MAX, { canDeslot: false }));
    expect(deslots).toBe(0);
    expect(done.warn).toBe(false);
  });
});

describe('time', () => {
  it('converts steps at 60 Hz to rounded milliseconds and back', () => {
    expect(ticksToMs(60)).toBe(1000);
    expect(ticksToMs(1)).toBe(17);
    expect(ticksToMs(250)).toBe(4167);
    expect(msToTicks(2000)).toBe(120);
    expect(msToTicks(15_000)).toBe(900);
  });
});
