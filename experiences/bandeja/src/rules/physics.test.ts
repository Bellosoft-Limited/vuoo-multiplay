import { describe, expect, it } from 'vitest';

import type { PanelSpec } from './panel.js';
import {
  BALL_R,
  BAR_MAX,
  BAR_MIN,
  BAR_SPEED,
  BARRIER_HALF,
  ballCentre,
  catchUpStep,
  heightForLevel,
  INPUT_TICKS,
  isBarDown,
  levelForHeight,
  MAX_TILT,
  MOVER_SPEED,
  moverAt,
  segmentEntry,
  SPAWN_GRACE_TICKS,
  spawnBall,
  STEP_DT,
  stepBall,
  stepBar,
  WALL_RESTITUTION,
  type Ball,
  type Bar,
} from './physics.js';

const flat = (height: number): Bar => ({ left: height, right: height });
/** Centre of a ball on a flat bar is this far above the bar. */
const LIFT = 24;
const STEP = BAR_SPEED * STEP_DT;

const noHoles: PanelSpec = { holeRadius: 30, holes: [], targets: [] };
const ball = (x: number, v = 0): Ball => ({ x, v, protectedPit: null, graceTicks: 0 });
const settings = (panel: PanelSpec = noHoles, openSides = false, closed: number[] = []) => ({
  panel,
  speed: 1,
  openSides,
  closed,
  elapsedTicks: 0,
});

describe('levels and heights', () => {
  it('maps 0..1000 onto the bar range, clamped', () => {
    expect(heightForLevel(0)).toBe(BAR_MIN);
    expect(heightForLevel(1000)).toBe(BAR_MAX);
    expect(heightForLevel(500)).toBe((BAR_MIN + BAR_MAX) / 2);
    expect(heightForLevel(-5)).toBe(BAR_MIN);
    expect(heightForLevel(2000)).toBe(BAR_MAX);
    expect(levelForHeight(heightForLevel(250))).toBe(250);
  });

  it('counts the bar as down only with both ends in the bottom zone', () => {
    expect(isBarDown(flat(BAR_MIN))).toBe(true);
    expect(isBarDown({ left: 120, right: 60 })).toBe(true);
    expect(isBarDown({ left: 121, right: 60 })).toBe(false);
  });
});

describe('stepBar', () => {
  it('moves each end towards its target at the bar speed, times the speed setting', () => {
    expect(stepBar(flat(100), { left: 500, right: 100 }, 1)).toEqual({
      left: 100 + STEP,
      right: 100,
      atLimit: false,
    });
    expect(stepBar(flat(100), { left: 100, right: 500 }, 2).right).toBeCloseTo(100 + 2 * STEP);
    expect(stepBar(flat(100), { left: 103, right: 98 }, 1)).toMatchObject({ left: 103, right: 98 });
  });

  it('stops the end that pushes past the tilt limit, without moving the other one', () => {
    const atLimit = { left: 60, right: 60 + MAX_TILT };
    expect(stepBar(atLimit, { left: 60, right: BAR_MAX }, 1)).toEqual({
      ...atLimit,
      atLimit: true,
    });
  });

  it('never pulls back an end that moved towards the other', () => {
    const bar = { left: 400, right: 400 + MAX_TILT };
    const next = stepBar(bar, { left: 402, right: BAR_MAX }, 1);
    expect(next.left).toBe(402);
    expect(next.right).toBeCloseTo(402 + MAX_TILT);
    expect(next.right - next.left).toBeCloseTo(MAX_TILT);
  });

  it('pulls back both ends by equal shares when both move apart', () => {
    const right = 300 + MAX_TILT - 10;
    const next = stepBar({ left: 300, right }, { left: BAR_MIN, right: BAR_MAX }, 1);
    // Each moved 6.67 apart; the excess of 3.33 is shared.
    expect(next.left).toBeCloseTo(300 - STEP + (2 * STEP - 10) / 2);
    expect(next.right - next.left).toBeCloseTo(MAX_TILT);
    expect(300 - next.left).toBeCloseTo(next.right - right);
  });

  it('spreads a far target over the steps until the next level, moving every step', () => {
    const catchUp = { left: catchUpStep(100, 550), right: 0 };
    expect(catchUp.left).toBe(450 / INPUT_TICKS);
    let bar: Bar = flat(100);
    for (let i = 1; i < INPUT_TICKS; i += 1) {
      bar = stepBar(bar, { left: 550, right: 100 }, 1, catchUp);
      expect(bar.left).toBeCloseTo(100 + i * catchUp.left);
      expect(bar.right).toBe(100);
    }
    expect(stepBar(bar, { left: 550, right: 100 }, 1, catchUp).left).toBe(550);
  });

  it('keeps the bar speed as the floor under a small catch-up step, going down as well', () => {
    expect(catchUpStep(700, 100)).toBe(600 / INPUT_TICKS);
    expect(
      stepBar(flat(500), { left: 400, right: 500 }, 1, { left: 1, right: 0 }).left,
    ).toBeCloseTo(500 - STEP);
  });

  it('applies the tilt limit to a catch-up step', () => {
    const atLimit = { left: 60, right: 60 + MAX_TILT };
    expect(stepBar(atLimit, { left: 60, right: BAR_MAX }, 1, { left: 0, right: 500 })).toEqual({
      ...atLimit,
      atLimit: true,
    });
  });

  it('applies the limit the same way with the left end higher', () => {
    const atLimit = { left: 60 + MAX_TILT, right: 60 };
    expect(stepBar(atLimit, { left: BAR_MAX, right: 60 }, 1)).toEqual({
      ...atLimit,
      atLimit: true,
    });
  });
});

describe('stepBall: rolling', () => {
  it('rolls towards the lower end', () => {
    const b = ball(500);
    const tilted = { left: 360, right: 60 };
    for (let i = 0; i < 30; i += 1) stepBall(b, tilted, tilted, settings());
    expect(b.v).toBeGreaterThan(0);
    expect(b.x).toBeGreaterThan(500);
  });

  it('stays put on a level bar', () => {
    const b = ball(500);
    stepBall(b, flat(300), flat(300), settings());
    expect(b).toEqual(ball(500));
  });

  it('bounces off the walls, losing speed', () => {
    const b = ball(BALL_R + 2, -300);
    expect(stepBall(b, flat(300), flat(300), settings())).toEqual({ kind: 'rolling' });
    expect(b.x).toBe(BALL_R);
    expect(b.v).toBeCloseTo(300 * (1 - 0.6 * STEP_DT) * WALL_RESTITUTION);
  });

  it('is lost off an end with open sides', () => {
    const b = ball(5, -600);
    expect(stepBall(b, flat(300), flat(300), settings(noHoles, true))).toEqual({ kind: 'offSide' });
    const right = ball(995, 600);
    expect(stepBall(right, flat(300), flat(300), settings(noHoles, true))).toEqual({
      kind: 'offSide',
    });
  });
});

describe('stepBall: capture', () => {
  const oneHole = (x: number, y: number, holeRadius = 30): PanelSpec => ({
    holeRadius,
    holes: [[x, y]],
    targets: [0],
  });

  it('falls into a hole it rolls over', () => {
    const b = ball(560, 600);
    const panel = oneHole(600, 300 + LIFT);
    let outcome = stepBall(b, flat(300), flat(300), settings(panel));
    for (let i = 0; i < 10 && outcome.kind === 'rolling'; i += 1) {
      outcome = stepBall(b, flat(300), flat(300), settings(panel));
    }
    expect(outcome).toEqual({ kind: 'fell', pit: { kind: 'hole', index: 0 } });
  });

  it('falls into a hole the bar carries it into', () => {
    const panel = oneHole(500, 300 + LIFT + 36);
    expect(stepBall(ball(500), flat(300), flat(307), settings(panel))).toEqual({
      kind: 'fell',
      pit: { kind: 'hole', index: 0 },
    });
    expect(stepBall(ball(600), flat(300), flat(307), settings(panel))).toEqual({ kind: 'rolling' });
  });

  it('checks the whole path of the step, not only where it ends', () => {
    // Both ends of the path are outside the circle; the middle crosses it.
    expect(segmentEntry({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 10 }, 20)).toBeCloseTo(
      (50 - Math.sqrt(300)) / 100,
    );
    expect(segmentEntry({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 30 }, 20)).toBeNull();
    expect(segmentEntry({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 50, y: 0 }, 20)).toBeNull();
    expect(segmentEntry({ x: 45, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 0 }, 20)).toBe(0);
  });

  it('rolls over a closed hole', () => {
    const panel: PanelSpec = { holeRadius: 30, holes: [[500, 300 + LIFT]], targets: [0] };
    const b = ball(470, 300);
    for (let i = 0; i < 20; i += 1) {
      expect(stepBall(b, flat(300), flat(300), settings(panel, false, [0]))).toEqual({
        kind: 'rolling',
      });
    }
    expect(b.x).toBeGreaterThan(530);
  });

  it('falls into the first hole along the path when one step crosses two', () => {
    // The step goes from x 530 to about 545; it enters hole 1 at about 533 and hole 0 at about 543.
    const panel: PanelSpec = {
      holeRadius: 24,
      holes: [
        [556, 300 + LIFT + 20],
        [546, 300 + LIFT - 20],
      ],
      targets: [0],
    };
    const b = ball(530, 900);
    expect(stepBall(b, flat(300), flat(300), settings(panel))).toEqual({
      kind: 'fell',
      pit: { kind: 'hole', index: 1 },
    });
    expect(b.x).toBeGreaterThan(543);
  });
});

describe('spawn protection', () => {
  // A hole right where a ball appears on a level bar at 476: the ball's centre is (500, 500).
  const bar = flat(500 - LIFT);
  const panel: PanelSpec = {
    holeRadius: 30,
    holes: [
      [500, 500],
      [640, 500],
    ],
    targets: [0],
  };

  it('protects a ball that appears over a hole from that hole', () => {
    expect(ballCentre(bar, 500)).toEqual({ x: 500, y: 500 });
    expect(spawnBall(panel, bar)).toEqual({
      x: 500,
      v: 0,
      protectedPit: { kind: 'hole', index: 0 },
      graceTicks: SPAWN_GRACE_TICKS,
    });
  });

  it('appears where it is asked, and is not protected from a closed hole', () => {
    expect(spawnBall(panel, bar, 640)).toMatchObject({
      x: 640,
      protectedPit: { kind: 'hole', index: 1 },
    });
    expect(spawnBall(panel, bar, 500, [0])).toEqual({
      x: 500,
      v: 0,
      protectedPit: null,
      graceTicks: 0,
    });
  });

  it('does not protect a ball that appears clear of every hole', () => {
    expect(spawnBall(panel, flat(300))).toEqual({
      x: 500,
      v: 0,
      protectedPit: null,
      graceTicks: 0,
    });
  });

  it('drops the ball into that hole when the protection runs out with the ball still over it', () => {
    const b = spawnBall(panel, bar);
    for (let i = 1; i < SPAWN_GRACE_TICKS; i += 1) {
      expect(stepBall(b, bar, bar, settings(panel))).toEqual({ kind: 'rolling' });
    }
    expect(stepBall(b, bar, bar, settings(panel))).toEqual({
      kind: 'fell',
      pit: { kind: 'hole', index: 0 },
    });
  });

  it('ends once the ball leaves the hole: the ball is ordinary again', () => {
    const b = spawnBall(panel, bar);
    b.v = -900;
    let steps = 0;
    while (b.protectedPit !== null && steps < 10) {
      expect(stepBall(b, bar, bar, settings(panel))).toEqual({ kind: 'rolling' });
      steps += 1;
    }
    expect(b.protectedPit).toBeNull();
    expect(b.graceTicks).toBe(0);
    // Rolling back over the hole now drops it in.
    b.v = 900;
    expect(stepBall(b, bar, bar, settings(panel))).toEqual({
      kind: 'fell',
      pit: { kind: 'hole', index: 0 },
    });
  });

  it('does not protect from the other holes', () => {
    const b = spawnBall(panel, bar);
    b.v = 900;
    let outcome = stepBall(b, bar, bar, settings(panel));
    for (let i = 0; i < 10 && outcome.kind === 'rolling'; i += 1) {
      outcome = stepBall(b, bar, bar, settings(panel));
    }
    expect(outcome).toEqual({ kind: 'fell', pit: { kind: 'hole', index: 1 } });
  });
});

describe('barriers', () => {
  const REACH = BALL_R + BARRIER_HALF;
  // A barrier at x 600 from 250 to 450; the ball's centre on a flat bar at 300 is at height 324.
  const walled: PanelSpec = { holeRadius: 30, holes: [], targets: [], barriers: [[600, 250, 450]] };

  it('bounces a ball rolling into it back to the side it came from', () => {
    const b = ball(600 - REACH - 2, 300);
    stepBall(b, flat(300), flat(300), settings(walled));
    expect(b.x).toBeCloseTo(600 - REACH);
    expect(b.v).toBeLessThan(0);
  });

  it('lets a ball pass above or below it', () => {
    const b = ball(600 - REACH - 2, 300);
    expect(stepBall(b, flat(700), flat(700), settings(walled))).toEqual({ kind: 'rolling' });
    expect(b.v).toBeGreaterThan(0);
    expect(b.x).toBeGreaterThan(600 - REACH);
  });

  it('pushes a ball the bar carries into its end out to the nearer side', () => {
    // From below the barrier's bottom end, the bar lifts the ball into it, a little right of its centre line.
    const b = ball(606);
    stepBall(b, flat(250 - LIFT - REACH), flat(250 - LIFT), settings(walled));
    expect(ballCentre(flat(250 - LIFT), b.x).x).toBeCloseTo(600 + REACH);
  });
});

describe('moving holes', () => {
  it('slide from the left end of the track to the right and back, at the speed of the game', () => {
    const mover = [600, 300, 600] as const;
    const ticksFor = (distance: number, speed = 1) =>
      Math.round(distance / (MOVER_SPEED * speed * STEP_DT));
    expect(moverAt(mover, 0, 1)).toEqual({ x: 300, y: 600 });
    expect(moverAt(mover, ticksFor(150), 1).x).toBeCloseTo(450);
    expect(moverAt(mover, ticksFor(300), 1).x).toBeCloseTo(600);
    expect(moverAt(mover, ticksFor(450), 1).x).toBeCloseTo(450);
    expect(moverAt(mover, ticksFor(600), 1).x).toBeCloseTo(300);
    expect(moverAt(mover, ticksFor(150, 2), 2).x).toBeCloseTo(450);
  });

  it('take a ball whose centre they pass under', () => {
    const panel: PanelSpec = { holeRadius: 30, holes: [], targets: [], movers: [[324, 300, 700]] };
    const b = ball(500);
    const at = (elapsedTicks: number) =>
      stepBall(b, flat(300), flat(300), { ...settings(panel), elapsedTicks });
    expect(at(0)).toEqual({ kind: 'rolling' });
    expect(at(Math.round(200 / (MOVER_SPEED * STEP_DT)))).toEqual({
      kind: 'fell',
      pit: { kind: 'mover', index: 0 },
    });
  });
});

describe('bombs', () => {
  it('take the ball like a hole, and protect a ball that appears over one', () => {
    const panel: PanelSpec = { holeRadius: 30, holes: [], targets: [], bombs: [[500, 324]] };
    expect(spawnBall(panel, flat(300))).toMatchObject({ protectedPit: { kind: 'bomb', index: 0 } });
    expect(stepBall(ball(470), flat(300), flat(300), settings(panel))).toEqual({
      kind: 'fell',
      pit: { kind: 'bomb', index: 0 },
    });
  });
});
