import { describe, expect, it } from 'vitest';

import { BODY_H, type Element, type Pool } from '../contracts.js';
import type { StepInput } from './input.js';
import { validateLevel, type Device, type Gem, type Level, type Mover } from './level.js';
import {
  COYOTE_STEPS,
  createWorld,
  inOpenDoor,
  JUMP_SPEED,
  respawn,
  RESPAWN_STEPS,
  SAFE_SPOT_DISTANCE,
  stepWorld,
  type World,
  type WorldEvent,
} from './physics.js';
import { FLOOR_Y, testLevel, type TestLevelOptions } from './test-support.js';

const NONE: StepInput = { intent: 0, jump: false, action: false };
const RIGHT: StepInput = { intent: 1, jump: false, action: false };
const LEFT: StepInput = { intent: -1, jump: false, action: false };
const JUMP: StepInput = { intent: 0, jump: true, action: false };
const ACTION: StepInput = { intent: 0, jump: false, action: true };

/** Standing on the floor: the top-left y of a body whose feet are at `FLOOR_Y`. */
const ON_FLOOR = FLOOR_Y - BODY_H;

/** A test level that passes `validateLevel`, so the physics never runs on a broken one. */
function level(options: TestLevelOptions = {}): Level {
  const built = testLevel(options);
  expect(validateLevel(built)).toEqual([]);
  return built;
}

function run(
  target: Level,
  world: World,
  steps: number,
  inputs: Partial<Record<Element, StepInput>> = {},
): WorldEvent[] {
  const events: WorldEvent[] = [];
  for (let i = 0; i < steps; i += 1) {
    events.push(
      ...stepWorld(target, world, { fire: inputs.fire ?? NONE, water: inputs.water ?? NONE }),
    );
  }
  return events;
}

/** Puts a character somewhere, at rest; `grounded` as the previous step would have left it. */
function place(world: World, element: Element, x: number, y: number, grounded = true): void {
  Object.assign(world.characters[element], { x, y, vx: 0, vy: 0, grounded });
}

describe('standing, running and jumping', () => {
  it('starts on the floor at its spawn and stays there', () => {
    const target = level();
    const world = createWorld(target);
    expect(world.characters.fire).toMatchObject({ x: 2.1, grounded: true, alive: true });
    run(target, world, 60);
    expect(world.characters.fire.y).toBeCloseTo(ON_FLOOR, 9);
    expect(world.characters.fire.grounded).toBe(true);
  });

  it('runs up to its top speed and faces where it goes', () => {
    const target = level();
    const world = createWorld(target);
    run(target, world, 30, { water: RIGHT });
    expect(world.characters.water.vx).toBeCloseTo(6, 9);
    expect(world.characters.water.facing).toBe(1);
    run(target, world, 1, { water: LEFT });
    expect(world.characters.water.facing).toBe(-1);
  });

  it('jumps about 3 tiles high (2.85) and lands again', () => {
    const target = level();
    const world = createWorld(target);
    let highest = world.characters.fire.y;
    for (let i = 0; i < 60; i += 1) {
      run(target, world, 1, { fire: i === 0 ? JUMP : NONE });
      highest = Math.min(highest, world.characters.fire.y);
    }
    const rise = ON_FLOOR - highest;
    expect(rise).toBeCloseTo(171 / 60, 9);
    expect(rise).toBeLessThan((JUMP_SPEED * JUMP_SPEED) / 120);
    expect(world.characters.fire.y).toBeCloseTo(ON_FLOOR, 9);
    expect(world.characters.fire.grounded).toBe(true);
  });

  it.each([
    [2, true],
    [3, false],
  ])('climbs onto a %i-tile ledge: %s', (height, climbs) => {
    const paint = Array.from({ length: height }, (_, i) => ({
      at: [6, FLOOR_Y - 1 - i] as [number, number],
      tiles: '######',
    }));
    const target = level({ paint });
    const world = createWorld(target);
    place(world, 'fire', 5.2, ON_FLOOR);
    run(target, world, 1, { fire: { ...RIGHT, jump: true } });
    run(target, world, 40, { fire: RIGHT });
    const feet = world.characters.fire.y + BODY_H;
    expect(feet).toBeCloseTo(climbs ? FLOOR_Y - height : FLOOR_Y, 9);
    expect(world.characters.fire.x > 5.2 + 1e-6).toBe(climbs);
  });

  it.each([
    [2, true],
    [COYOTE_STEPS, false],
  ])('jumps %i steps after walking off a ledge (coyote time): %s', (late, jumps) => {
    const target = level({ paint: [{ at: [6, 13], tiles: '####' }] });
    const world = createWorld(target);
    place(world, 'fire', 9.1, 13 - BODY_H);
    for (let i = 0; i < 60 && world.characters.fire.grounded; i += 1) {
      run(target, world, 1, { fire: RIGHT });
    }
    expect(world.characters.fire.grounded).toBe(false);
    run(target, world, late - 1, { fire: RIGHT });
    run(target, world, 1, { fire: { ...RIGHT, jump: true } });
    expect(world.characters.fire.vy < 0).toBe(jumps);
  });

  it.each([
    [3, true],
    [10, false],
  ])('a jump pressed %i steps before landing jumps on landing (buffer): %s', (early, jumps) => {
    const target = level();
    const probe = createWorld(target);
    run(target, probe, 1, { fire: JUMP });
    let landing = 1;
    while (!probe.characters.fire.grounded && landing < 120) {
      run(target, probe, 1);
      landing += 1;
    }
    const world = createWorld(target);
    run(target, world, 1, { fire: JUMP });
    run(target, world, landing - early - 2);
    run(target, world, 1, { fire: JUMP });
    run(target, world, early + 1);
    expect(world.characters.fire.vy < 0).toBe(jumps);
  });

  it('treats the grid edges as solid', () => {
    // The level rules keep the border wall (OPEN_BORDER); the physics does not count on it.
    const paint = Array.from({ length: FLOOR_Y - 1 }, (_, i) => ({
      at: [0, i + 1] as [number, number],
      tiles: '.',
    }));
    paint.push(
      ...Array.from({ length: FLOOR_Y - 1 }, (_, i) => ({
        at: [31, i + 1] as [number, number],
        tiles: '.',
      })),
    );
    const target = testLevel({ paint });
    expect(validateLevel(target).map((issue) => issue.code)).toEqual(['OPEN_BORDER']);
    const world = createWorld(target);
    run(target, world, 300, { fire: LEFT, water: RIGHT });
    expect(world.characters.fire.x).toBe(0);
    expect(world.characters.water.x).toBeCloseTo(31.2, 9);
  });
});

describe('one-way platforms', () => {
  it('lets a character jump up through and land on top, and holds it there', () => {
    const target = level({ paint: [{ at: [6, 14], tiles: '-------' }] });
    const world = createWorld(target);
    place(world, 'fire', 8.1, ON_FLOOR);
    run(target, world, 1, { fire: JUMP });
    run(target, world, 60);
    expect(world.characters.fire.y + BODY_H).toBeCloseTo(14, 9);
    expect(world.characters.fire.grounded).toBe(true);
    run(target, world, 60);
    expect(world.characters.fire.y + BODY_H).toBeCloseTo(14, 9);
  });

  it('does not block from the side', () => {
    const target = level({ paint: [{ at: [6, 15], tiles: '-' }] });
    const world = createWorld(target);
    run(target, world, 60, { water: RIGHT });
    expect(world.characters.water.x).toBeGreaterThan(7);
  });
});

describe('pools', () => {
  const POOL_TILE: Record<Pool, string> = { lava: 'L', water: 'W', acid: 'A' };

  it.each([
    ['lava', 'fire', false],
    ['lava', 'water', true],
    ['water', 'fire', true],
    ['water', 'water', false],
    ['acid', 'fire', true],
    ['acid', 'water', true],
  ] as const)('%s with %s: dies %s', (pool, element, dies) => {
    const target = level({ paint: [{ at: [8, FLOOR_Y], tiles: POOL_TILE[pool].repeat(3) }] });
    const world = createWorld(target);
    let deepest = 0;
    const events: WorldEvent[] = [];
    for (let i = 0; i < 200; i += 1) {
      events.push(...run(target, world, 1, { [element]: RIGHT }));
      deepest = Math.max(deepest, world.characters[element].y);
    }
    const character = world.characters[element];
    if (dies) {
      expect(events).toContainEqual({ type: 'died', element, cause: pool });
      expect(character).toMatchObject({ alive: false, respawnSteps: RESPAWN_STEPS });
      // The body stays where it died, for the vanish effect.
      expect(character.x).toBeGreaterThan(7);
      expect(character.x).toBeLessThan(11);
    } else {
      expect(events.filter((event) => event.type === 'died')).toEqual([]);
      // It sank half a tile into the liquid, then walked out onto the floor on the far side.
      expect(deepest).toBeCloseTo(ON_FLOOR + 0.5, 9);
      expect(character.x).toBeGreaterThan(12);
      expect(character.y).toBeCloseTo(ON_FLOOR, 9);
    }
  });

  it('kills only on touching the liquid: jumping over a pool is safe', () => {
    const target = level({ paint: [{ at: [6, FLOOR_Y], tiles: 'AA' }] });
    const world = createWorld(target);
    place(world, 'fire', 4.5, ON_FLOOR);
    run(target, world, 1, { fire: { ...RIGHT, jump: true } });
    const events = run(target, world, 60, { fire: RIGHT });
    expect(events).toEqual([]);
    expect(world.characters.fire.alive).toBe(true);
    expect(world.characters.fire.x).toBeGreaterThan(8);
  });

  it('leaves a dead character where it died and ignores its input', () => {
    const target = level({ paint: [{ at: [8, FLOOR_Y], tiles: 'WWW' }] });
    const world = createWorld(target);
    run(target, world, 150, { fire: RIGHT });
    const where = { ...world.characters.fire };
    run(target, world, 30, { fire: { ...RIGHT, jump: true } });
    expect(world.characters.fire).toEqual(where);
  });
});

describe('characters pass through each other', () => {
  it('walks through the partner without pushing it', () => {
    const target = level();
    const world = createWorld(target);
    run(target, world, 60, { fire: RIGHT });
    expect(world.characters.fire.x).toBeGreaterThan(6);
    expect(world.characters.water.x).toBe(4.1);
  });

  it('cannot stand on the partner', () => {
    const target = level();
    const world = createWorld(target);
    place(world, 'fire', 4.1, ON_FLOOR - 2, false);
    run(target, world, 60);
    expect(world.characters.fire.y).toBeCloseTo(ON_FLOOR, 9);
  });
});

describe('gems and doors', () => {
  const gems: Gem[] = [
    { element: 'fire', at: [6, 15] },
    { element: 'water', at: [8, 15] },
    { element: 'fire', at: [10, 15] },
  ];

  it('lets each character collect only its own gems, and opens its door after the last one', () => {
    const target = level({ gems });
    const world = createWorld(target);
    expect(world.doorsOpen).toEqual({ fire: false, water: false });
    const events = run(target, world, 120, { fire: RIGHT });
    expect(events).toEqual([
      { type: 'gemCollected', element: 'fire', gemIndex: 0, collected: 1, total: 2 },
      { type: 'gemCollected', element: 'fire', gemIndex: 2, collected: 2, total: 2 },
      { type: 'doorOpened', element: 'fire' },
    ]);
    expect(world.gems).toEqual([true, false, true]);
    expect(world.doorsOpen).toEqual({ fire: true, water: false });
    expect(run(target, world, 120, { water: RIGHT })).toEqual([
      { type: 'gemCollected', element: 'water', gemIndex: 1, collected: 1, total: 1 },
      { type: 'doorOpened', element: 'water' },
    ]);
  });

  it('opens a door from the start when its element has no gems', () => {
    const world = createWorld(level({ gems: [{ element: 'water', at: [8, 15] }] }));
    expect(world.doorsOpen).toEqual({ fire: true, water: false });
  });

  it('finds a character in its own open door only', () => {
    const target = level({ gems: [{ element: 'water', at: [8, 15] }] });
    const world = createWorld(target);
    place(world, 'fire', 27.1, ON_FLOOR);
    place(world, 'water', 29.1, ON_FLOOR);
    expect(inOpenDoor(target, world, 'fire')).toBe(true);
    expect(inOpenDoor(target, world, 'water')).toBe(false);
    world.doorsOpen.water = true;
    expect(inOpenDoor(target, world, 'water')).toBe(true);
    // In the partner's door, or beside its own, does not count.
    place(world, 'water', 27.1, ON_FLOOR);
    expect(inOpenDoor(target, world, 'water')).toBe(false);
    place(world, 'fire', 25.9, ON_FLOOR);
    expect(inOpenDoor(target, world, 'fire')).toBe(false);
  });
});

describe('devices', () => {
  const devices: Device[] = [{ id: 'lever', kind: 'lever', at: [8, 15] }];

  it('toggles a lever on an Action press while overlapping it, once per press', () => {
    const target = level({ devices });
    const world = createWorld(target);
    expect(run(target, world, 1, { fire: ACTION })).toEqual([]);
    place(world, 'fire', 8.1, ON_FLOOR);
    expect(run(target, world, 1, { fire: ACTION })).toEqual([
      { type: 'deviceChanged', deviceIndex: 0, active: true },
    ]);
    expect(run(target, world, 30)).toEqual([]);
    expect(world.devices).toEqual([true]);
    run(target, world, 1, { fire: ACTION });
    expect(world.devices).toEqual([false]);
  });

  it('toggles once when both characters press at the same step; either may use it', () => {
    const target = level({ devices });
    const world = createWorld(target);
    place(world, 'fire', 8.1, ON_FLOOR);
    place(world, 'water', 8.2, ON_FLOOR);
    run(target, world, 1, { fire: ACTION, water: ACTION });
    expect(world.devices).toEqual([true]);
    run(target, world, 1, { water: ACTION });
    expect(world.devices).toEqual([false]);
  });

  it('holds a button down only while a character stands on it', () => {
    const target = level({ devices: [{ id: 'button', kind: 'button', at: [8, 15] }] });
    const world = createWorld(target);
    place(world, 'water', 8.1, ON_FLOOR);
    expect(run(target, world, 1)).toEqual([
      { type: 'deviceChanged', deviceIndex: 0, active: true },
    ]);
    // In the air above it, it is not pressed.
    run(target, world, 1, { water: JUMP });
    expect(world.devices).toEqual([false]);
    run(target, world, 60);
    expect(world.devices).toEqual([true]);
    run(target, world, 30, { water: LEFT });
    expect(world.devices).toEqual([false]);
    place(world, 'fire', 8.1, ON_FLOOR);
    run(target, world, 1);
    expect(world.devices).toEqual([true]);
  });
});

describe('movers', () => {
  const lever: Device = { id: 'lever', kind: 'lever', at: [20, 15] };
  const lift: Mover = {
    id: 'lift',
    kind: 'platform',
    size: [3, 1],
    from: [12, 13],
    to: [12, 9],
    speed: 2,
    triggeredBy: ['lever'],
  };

  it('turns around at every change of one of its devices: toward `to` while an odd number is active', () => {
    const target = level({
      devices: [lever, { id: 'other', kind: 'lever', at: [22, 15] }],
      movers: [{ ...lift, triggeredBy: ['lever', 'other'] }],
    });
    const world = createWorld(target);
    world.devices[1] = true;
    run(target, world, 30);
    expect(world.movers[0]?.y).toBeCloseTo(12, 9);
    run(target, world, 120);
    expect(world.movers[0]).toEqual({ x: 12, y: 9 });
    // Both on: back to `from`.
    world.devices[0] = true;
    run(target, world, 150);
    expect(world.movers[0]).toEqual({ x: 12, y: 13 });
    // One of them off again: toward `to`.
    world.devices[1] = false;
    run(target, world, 150);
    expect(world.movers[0]).toEqual({ x: 12, y: 9 });
    world.devices[0] = false;
    run(target, world, 150);
    expect(world.movers[0]).toEqual({ x: 12, y: 13 });
  });

  it('sends a gate back when a second button is pressed while the first is still held', () => {
    const gate: Mover = {
      id: 'gate',
      kind: 'gate',
      size: [1, 3],
      from: [14, 13],
      to: [18, 13],
      speed: 4,
      triggeredBy: ['button-1', 'button-2'],
    };
    const target = level({
      devices: [
        { id: 'button-1', kind: 'button', at: [6, 15] },
        { id: 'button-2', kind: 'button', at: [9, 15] },
      ],
      movers: [gate],
    });
    const world = createWorld(target);
    place(world, 'fire', 6.1, ON_FLOOR);
    run(target, world, 90);
    expect(world.movers[0]).toEqual({ x: 18, y: 13 });
    place(world, 'water', 9.1, ON_FLOOR);
    run(target, world, 90);
    expect(world.devices).toEqual([true, true]);
    expect(world.movers[0]).toEqual({ x: 14, y: 13 });
    // Fire steps off button 1: over to `to` again.
    run(target, world, 90, { fire: LEFT });
    expect(world.devices).toEqual([false, true]);
    expect(world.movers[0]).toEqual({ x: 18, y: 13 });
  });

  it('counts a device it names twice once', () => {
    const target = level({
      devices: [lever],
      movers: [{ ...lift, triggeredBy: ['lever', 'lever'] }],
    });
    const world = createWorld(target);
    world.devices[0] = true;
    run(target, world, 150);
    expect(world.movers[0]).toEqual({ x: 12, y: 9 });
  });

  it('is solid: a character stands on it', () => {
    const target = level({ devices: [lever], movers: [lift] });
    const world = createWorld(target);
    place(world, 'fire', 12.5, 10, false);
    run(target, world, 60);
    expect(world.characters.fire.y + BODY_H).toBeCloseTo(13, 9);
    expect(world.characters.fire.grounded).toBe(true);
  });

  it('lifts a rider up and carries it down without letting it go', () => {
    const target = level({ devices: [lever], movers: [lift] });
    const world = createWorld(target);
    place(world, 'water', 12.5, 13 - BODY_H);
    world.devices[0] = true;
    run(target, world, 150);
    expect(world.characters.water.y).toBeCloseTo(9 - BODY_H, 9);
    world.devices[0] = false;
    for (let i = 0; i < 150; i += 1) {
      run(target, world, 1);
      expect(world.characters.water.grounded).toBe(true);
    }
    expect(world.characters.water.y).toBeCloseTo(13 - BODY_H, 9);
  });

  it('carries a rider sideways', () => {
    const bridge: Mover = { ...lift, id: 'bridge', from: [8, 12], to: [14, 12], speed: 3 };
    const target = level({ devices: [lever], movers: [bridge] });
    const world = createWorld(target);
    place(world, 'water', 9.1, 12 - BODY_H);
    world.devices[0] = true;
    run(target, world, 150);
    expect(world.movers[0]).toEqual({ x: 14, y: 12 });
    expect(world.characters.water.x).toBeCloseTo(15.1, 9);
    expect(world.characters.water.grounded).toBe(true);
  });

  it('never crushes: a descending gate stops on a character and carries on once it leaves', () => {
    const gate: Mover = {
      id: 'gate',
      kind: 'gate',
      size: [1, 3],
      from: [12, 10],
      to: [12, 13],
      speed: 4,
      triggeredBy: ['lever'],
    };
    const target = level({ devices: [lever], movers: [gate] });
    const world = createWorld(target);
    place(world, 'fire', 11.7, ON_FLOOR);
    world.devices[0] = true;
    run(target, world, 60);
    expect(world.movers[0]?.y).toBeCloseTo(ON_FLOOR - 3, 9);
    expect(world.characters.fire).toMatchObject({ alive: true, y: ON_FLOOR });
    run(target, world, 60, { fire: LEFT });
    run(target, world, 60);
    expect(world.movers[0]).toEqual({ x: 12, y: 13 });
  });

  it('never shoves: a gate moving sideways stops at a character', () => {
    const gate: Mover = {
      id: 'gate',
      kind: 'gate',
      size: [1, 2],
      from: [8, 14],
      to: [14, 14],
      speed: 4,
      triggeredBy: ['lever'],
    };
    const target = level({ devices: [lever], movers: [gate] });
    const world = createWorld(target);
    place(world, 'water', 11.1, ON_FLOOR);
    world.devices[0] = true;
    run(target, world, 60);
    expect(world.movers[0]?.x).toBeCloseTo(10.1, 9);
    expect(world.characters.water.x).toBe(11.1);
    run(target, world, 120, { water: RIGHT });
    run(target, world, 30);
    expect(world.movers[0]).toEqual({ x: 14, y: 14 });
  });

  it('stops rising when its rider meets a ceiling', () => {
    const target = level({
      devices: [lever],
      movers: [lift],
      paint: [{ at: [12, 8], tiles: '###' }],
    });
    const world = createWorld(target);
    place(world, 'fire', 12.5, 13 - BODY_H);
    world.devices[0] = true;
    run(target, world, 150);
    expect(world.characters.fire.y).toBeCloseTo(9, 9);
    expect(world.movers[0]?.y).toBeCloseTo(9 + BODY_H, 9);
    expect(world.characters.fire.alive).toBe(true);
    // Without the rider it goes all the way.
    run(target, world, 60, { fire: LEFT });
    run(target, world, 60);
    expect(world.movers[0]).toEqual({ x: 12, y: 9 });
  });
});

describe('ground trail and respawn', () => {
  const lever: Device = { id: 'lever', kind: 'lever', at: [20, 15] };
  const lift: Mover = {
    id: 'lift',
    kind: 'platform',
    size: [3, 1],
    from: [12, 13],
    to: [12, 9],
    speed: 2,
    triggeredBy: ['lever'],
  };
  const gate: Mover = {
    id: 'gate',
    kind: 'gate',
    size: [1, 3],
    from: [6, 10],
    to: [6, 13],
    speed: 4,
    triggeredBy: ['lever'],
  };
  const floor = (...xs: number[]) => xs.map((x) => ({ x, y: ON_FLOOR }));
  /** Water dead at `x` on the floor, its trail on the floor at `trail`, the gate down over x 6. */
  function waterFellAt(x: number, trail: number[]): { target: Level; world: World } {
    const target = level({ devices: [lever], movers: [gate] });
    const world = createWorld(target);
    world.movers[0] = { x: 6, y: 13 };
    world.groundTrail.water = floor(...trail);
    place(world, 'water', x, ON_FLOOR, false);
    world.characters.water.alive = false;
    return { target, world };
  }

  it('starts on the spawn and follows the character on the floor, never into the pool that kills it', () => {
    const target = level({ paint: [{ at: [8, FLOOR_Y], tiles: 'WWW' }] });
    const world = createWorld(target);
    expect(world.groundTrail.fire).toEqual([{ x: 2.1, y: world.characters.fire.y }]);
    run(target, world, 200, { fire: RIGHT });
    expect(world.characters.fire.alive).toBe(false);
    const trail = world.groundTrail.fire;
    // Spots on the floor left of the pool, half a tile apart at least, the newest by its edge.
    expect(trail.every((spot) => Math.abs(spot.y - ON_FLOOR) < 1e-9 && spot.x < 8)).toBe(true);
    trail.slice(1).forEach((spot, index) => {
      expect(spot.x - (trail[index]?.x ?? 0)).toBeGreaterThanOrEqual(0.5);
    });
    expect(trail.at(-1)?.x).toBeGreaterThan(6);
  });

  it('counts the floor of a pool that does not kill it: Fire wading through lava', () => {
    const target = level({ paint: [{ at: [8, FLOOR_Y], tiles: 'LLL' }] });
    const world = createWorld(target);
    place(world, 'fire', 8.5, ON_FLOOR + 0.5);
    run(target, world, 2);
    expect(world.characters.fire.alive).toBe(true);
    expect(world.groundTrail.fire.at(-1)?.x).toBeCloseTo(8.5, 9);
  });

  it('does not count a mover: a ride keeps the trail it boarded from', () => {
    const target = level({ devices: [lever], movers: [lift] });
    const world = createWorld(target);
    const boarded = structuredClone(world.groundTrail.water);
    place(world, 'water', 12.5, 13 - BODY_H);
    world.devices[0] = true;
    run(target, world, 60);
    expect(world.characters.water.grounded).toBe(true);
    expect(world.groundTrail.water).toEqual(boarded);
  });

  it('keeps the newest 32 spots of a long walk', () => {
    const target = level();
    const world = createWorld(target);
    run(target, world, 400, { fire: RIGHT });
    expect(world.groundTrail.fire).toHaveLength(32);
    expect(world.groundTrail.fire[0]?.x).toBeGreaterThan(10);
  });

  it('puts the character back at its spawn, or with `safe-spot` a few tiles back from where it fell', () => {
    const target = level({ paint: [{ at: [8, FLOOR_Y], tiles: 'WWW' }] });
    const world = createWorld(target);
    run(target, world, 200, { fire: RIGHT });
    const fell = { x: world.characters.fire.x, y: world.characters.fire.y };
    const trail = structuredClone(world.groundTrail.fire);

    respawn(target, world, 'fire', 'safe-spot');
    const back = world.characters.fire;
    expect(back).toMatchObject({
      alive: true,
      respawnSteps: 0,
      vx: 0,
      vy: 0,
      facing: 1,
      grounded: true,
    });
    // The newest spot of the trail at least SAFE_SPOT_DISTANCE away, on the floor, and the trail now ends there.
    const index = trail.findLastIndex(
      (spot) => Math.hypot(spot.x - fell.x, spot.y - fell.y) >= SAFE_SPOT_DISTANCE,
    );
    expect(index).toBeGreaterThan(0);
    expect({ x: back.x, y: back.y }).toEqual(trail[index]);
    expect(Math.hypot(back.x - fell.x, back.y - fell.y)).toBeGreaterThanOrEqual(SAFE_SPOT_DISTANCE);
    expect(world.groundTrail.fire).toEqual(trail.slice(0, index + 1));
    // It stands still out of the water: no second death.
    expect(run(target, world, 60)).toEqual([]);

    run(target, world, 200, { fire: RIGHT });
    respawn(target, world, 'fire', 'start');
    expect(world.characters.fire).toMatchObject({ x: 2.1, alive: true, grounded: true });
    expect(world.groundTrail.fire).toEqual([{ x: 2.1, y: world.characters.fire.y }]);
  });

  it('skips a spot a mover covers for an older one', () => {
    const { target, world } = waterFellAt(12.1, [3.1, 6.1, 10.1]);
    // 10.1 is too close to the fall, and the gate is down over 6.1.
    respawn(target, world, 'water', 'safe-spot');
    expect(world.characters.water).toMatchObject({ x: 3.1, y: ON_FLOOR, alive: true });
    expect(world.groundTrail.water).toEqual(floor(3.1));
  });

  it('takes the farthest spot when none is far enough, and the spawn when movers cover them all', () => {
    const near = waterFellAt(12.1, [10.1, 11.1]);
    respawn(near.target, near.world, 'water', 'safe-spot');
    expect(near.world.characters.water).toMatchObject({ x: 10.1, alive: true });

    const covered = waterFellAt(12.1, [6.1]);
    respawn(covered.target, covered.world, 'water', 'safe-spot');
    expect(covered.world.characters.water).toMatchObject({ x: 4.1, alive: true });
    expect(covered.world.groundTrail.water).toEqual(floor(4.1));
  });
});

describe('determinism', () => {
  it('gives the same world for the same inputs', () => {
    const target = level({
      paint: [
        { at: [6, 14], tiles: '----' },
        { at: [16, FLOOR_Y], tiles: 'LLWW' },
      ],
      gems: [
        { element: 'fire', at: [9, 12] },
        { element: 'water', at: [11, 15] },
      ],
      devices: [
        { id: 'lever', kind: 'lever', at: [10, 15] },
        { id: 'button', kind: 'button', at: [13, 15] },
      ],
      movers: [
        {
          id: 'lift',
          kind: 'platform',
          size: [2, 1],
          from: [22, 13],
          to: [22, 9],
          speed: 2,
          triggeredBy: ['lever', 'button'],
        },
      ],
    });
    const play = () => {
      const world = createWorld(target);
      const events: WorldEvent[] = [];
      for (let i = 0; i < 900; i += 1) {
        // Runs of 40 steps in a fixed pattern of directions, with presses at fixed steps.
        const pick = (seed: number): StepInput => ({
          intent: ([1, 1, 0, -1, 1] as const)[Math.floor((i + seed) / 40) % 5] ?? 0,
          jump: (i + seed) % 45 === 0,
          action: (i + seed) % 50 === 0,
        });
        events.push(...stepWorld(target, world, { fire: pick(7), water: pick(11) }));
      }
      return { world, events };
    };
    const first = play();
    expect(first.events.length).toBeGreaterThan(0);
    expect(JSON.stringify(play())).toBe(JSON.stringify(first));
  });
});
