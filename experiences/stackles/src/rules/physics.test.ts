import { describe, expect, it } from 'vitest';

import { BUTTONS } from '../contracts.js';
import {
  COYOTE_STEPS,
  PLAYER_H,
  PLAYER_W,
  type CrateSpec,
  type LevelData,
  type Rect,
} from './level.js';
import { createWorld, setGhost, step, type Body, type World, type WorldEvent } from './physics.js';

const FLOOR_Y = 10;

function level(overrides: Partial<LevelData> = {}): LevelData {
  return {
    width: 60,
    height: 12,
    viewWidth: 16,
    solids: [{ x: 0, y: FLOOR_Y, w: 60, h: 2 }],
    checkpoints: [{ x: 1, y: FLOOR_Y }],
    crates: [],
    star: { x: 40, y: 8 },
    gate: { x: 50, y: 8, w: 1.5, h: 2 },
    restart: 'checkpoint',
    ...overrides,
  };
}

const none = new Map<number, number>();
const input = (...entries: [number, number][]) => new Map(entries);

function run(world: World, steps: number, inputs: ReadonlyMap<number, number> = none) {
  const events: WorldEvent[] = [];
  for (let i = 0; i < steps; i += 1) events.push(...step(world, inputs));
  return events;
}

function body(world: World, id: number): Body {
  const found = world.bodies.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`no body ${id}`);
  return found;
}

function place(world: World, id: number, x: number, y: number): Body {
  const target = body(world, id);
  target.x = x;
  target.y = y;
  return target;
}

describe('standing and jumping', () => {
  it('rests on the floor and stays put', () => {
    const world = createWorld(level(), [1]);
    run(world, 120);
    const player = body(world, 1);
    expect(player.grounded).toBe(true);
    expect(player.y).toBeCloseTo(FLOOR_Y - PLAYER_H, 5);
  });

  it('jumps to a fixed height and lands again', () => {
    const world = createWorld(level(), [1]);
    run(world, 5);
    let highest = body(world, 1).y;
    for (let i = 0; i < 90; i += 1) {
      step(world, input([1, i === 0 ? BUTTONS.jump : 0]));
      highest = Math.min(highest, body(world, 1).y);
    }
    const rise = FLOOR_Y - PLAYER_H - highest;
    expect(rise).toBeGreaterThan(1.3);
    expect(rise).toBeLessThan(1.8);
    expect(body(world, 1).grounded).toBe(true);
  });

  it('allows a jump shortly after leaving a ledge (coyote time) but not long after', () => {
    const ledge = level({ solids: [{ x: 0, y: FLOOR_Y, w: 4, h: 2 }] });
    for (const [delay, expected] of [
      [COYOTE_STEPS - 2, true],
      [COYOTE_STEPS + 6, false],
    ] as const) {
      const world = createWorld(ledge, [1]);
      place(world, 1, 3.5, FLOOR_Y - PLAYER_H);
      run(world, 5);
      // Walk off the ledge until just past the edge, then wait `delay` steps in the air.
      let steps = 0;
      while (body(world, 1).grounded && steps < 120) {
        step(world, input([1, BUTTONS.right]));
        steps += 1;
      }
      run(world, delay);
      step(world, input([1, BUTTONS.jump]));
      expect(body(world, 1).vy < 0).toBe(expected);
    }
  });

  it('remembers a jump pressed just before landing (jump buffer) but not too early', () => {
    for (const [early, expected] of [
      [4, true],
      [30, false],
    ] as const) {
      const world = createWorld(level(), [1]);
      place(world, 1, 5, FLOOR_Y - PLAYER_H - 1);
      // Press jump `early` steps before touching the floor.
      let pressed = false;
      let jumped = false;
      for (let i = 0; i < 80 && !jumped; i += 1) {
        const distance = FLOOR_Y - (body(world, 1).y + PLAYER_H);
        const fallSteps = Math.sqrt((2 * distance) / 60) * 60;
        const press = !pressed && fallSteps <= early;
        if (press) pressed = true;
        step(world, input([1, press ? BUTTONS.jump : 0]));
        if (body(world, 1).vy < -5) jumped = true;
      }
      expect(jumped).toBe(expected);
    }
  });
});

describe('players are solid to each other', () => {
  it('stands a stack of eight on one another and keeps it stable', () => {
    const world = createWorld(level(), [1, 2, 3, 4, 5, 6, 7, 8]);
    for (let n = 1; n <= 8; n += 1) place(world, n, 10, FLOOR_Y - n * PLAYER_H - n * 0.05);
    run(world, 240);
    for (let n = 1; n <= 8; n += 1) {
      const player = body(world, n);
      expect(player.grounded).toBe(true);
      expect(player.y).toBeCloseTo(FLOOR_Y - n * PLAYER_H, 4);
    }
    expect(body(world, 8).support).toBe(7);
    expect(body(world, 1).support).toBeNull();
  });

  it('carries whoever stands on top when the one below walks', () => {
    const world = createWorld(level(), [1, 2]);
    place(world, 1, 10, FLOOR_Y - PLAYER_H);
    place(world, 2, 10, FLOOR_Y - 2 * PLAYER_H - 0.01);
    run(world, 30);
    const offset = body(world, 2).x - body(world, 1).x;
    run(world, 90, input([1, BUTTONS.right]));
    expect(body(world, 1).x).toBeGreaterThan(12);
    expect(body(world, 2).x - body(world, 1).x).toBeCloseTo(offset, 4);
    expect(body(world, 2).grounded).toBe(true);
    expect(body(world, 2).support).toBe(1);
  });

  it('lifts the player on top when the one below jumps', () => {
    const world = createWorld(level(), [1, 2]);
    place(world, 1, 10, FLOOR_Y - PLAYER_H);
    place(world, 2, 10, FLOOR_Y - 2 * PLAYER_H - 0.01);
    run(world, 30);
    const before = body(world, 2).y;
    step(world, input([1, BUTTONS.jump]));
    run(world, 8, input([1, 0]));
    expect(body(world, 2).y).toBeLessThan(before - 0.3);
  });

  it('lets a player climb a stack to reach a ledge no single jump reaches', () => {
    const ledgeTop = FLOOR_Y - 2;
    const world = createWorld(
      level({
        solids: [
          { x: 0, y: FLOOR_Y, w: 60, h: 2 },
          { x: 14, y: ledgeTop, w: 6, h: 3 },
        ],
      }),
      [1, 2],
    );
    place(world, 1, 12.4, FLOOR_Y - PLAYER_H);
    place(world, 2, 12.4, FLOOR_Y - 2 * PLAYER_H - 0.01);
    run(world, 30);
    // Player 2 jumps off player 1's head toward the ledge and walks onto it.
    run(world, 40, input([2, BUTTONS.right | BUTTONS.jump]));
    expect(body(world, 2).x).toBeGreaterThan(14);
    expect(body(world, 2).y + PLAYER_H).toBeLessThanOrEqual(ledgeTop + 0.01);
  });
});

describe('stack height', () => {
  it('a single jump cannot reach the ledge that the stack reaches', () => {
    const world = createWorld(
      level({
        solids: [
          { x: 0, y: FLOOR_Y, w: 60, h: 2 },
          { x: 14, y: FLOOR_Y - 2, w: 6, h: 3 },
        ],
      }),
      [1],
    );
    place(world, 1, 12.4, FLOOR_Y - PLAYER_H);
    run(world, 60, input([1, BUTTONS.right | BUTTONS.jump]));
    expect(body(world, 1).x).toBeLessThan(14);
  });
});

describe('summed pushing', () => {
  const crate = (weight: number): CrateSpec => ({ x: 8, y: FLOOR_Y - 1, w: 1, h: 1, weight });

  it('does not move a weight-2 crate with one pusher', () => {
    const world = createWorld(level({ crates: [crate(2)] }), [1]);
    place(world, 1, 7.2, FLOOR_Y - PLAYER_H);
    run(world, 120, input([1, BUTTONS.right]));
    expect(body(world, 100).x).toBeCloseTo(8, 4);
    expect(body(world, 1).x).toBeCloseTo(7.2, 2);
  });

  it('moves a weight-2 crate when two players push together, whatever the id order', () => {
    for (const ids of [
      [1, 2],
      [2, 1],
    ] as const) {
      const world = createWorld(level({ crates: [crate(2)] }), [1, 2]);
      const [front, back] = ids;
      place(world, front, 7.2, FLOOR_Y - PLAYER_H);
      place(world, back, 6.4, FLOOR_Y - PLAYER_H);
      run(world, 90, input([1, BUTTONS.right], [2, BUTTONS.right]));
      expect(body(world, 100).x).toBeGreaterThan(9);
    }
  });

  it('moves the crate at pusher speed, not twice as fast', () => {
    const world = createWorld(level({ crates: [crate(1)] }), [1, 2]);
    place(world, 1, 6.4, FLOOR_Y - PLAYER_H);
    place(world, 2, 7.2, FLOOR_Y - PLAYER_H);
    run(world, 60, input([1, BUTTONS.right], [2, BUTTONS.right]));
    // At most max speed (4.5 tiles/s) over one second, plus the initial gap.
    expect(body(world, 100).x - 8).toBeLessThanOrEqual(4.6);
  });

  it('is blocked by a wall behind the crate', () => {
    const world = createWorld(
      level({
        crates: [crate(1)],
        solids: [
          { x: 0, y: FLOOR_Y, w: 60, h: 2 },
          { x: 10, y: 5, w: 2, h: 5 },
        ],
      }),
      [1],
    );
    place(world, 1, 7.2, FLOOR_Y - PLAYER_H);
    run(world, 200, input([1, BUTTONS.right]));
    expect(body(world, 100).x + 1).toBeLessThanOrEqual(10 + 1e-6);
  });
});

describe('camera', () => {
  it('holds the player at the front: the group has to move together', () => {
    const world = createWorld(level(), [1, 2]);
    place(world, 1, 2, FLOOR_Y - PLAYER_H);
    place(world, 2, 1, FLOOR_Y - PLAYER_H);
    run(world, 400, input([1, BUTTONS.right]));
    const leader = body(world, 1);
    const stayer = body(world, 2);
    expect(leader.x + PLAYER_W).toBeLessThanOrEqual(stayer.x + 16 + 1e-6);
    expect(world.cameraX).toBeLessThanOrEqual(stayer.x + 1e-6);
  });

  it('follows the group when everybody moves', () => {
    const world = createWorld(level(), [1, 2]);
    place(world, 1, 2, FLOOR_Y - PLAYER_H);
    place(world, 2, 1, FLOOR_Y - PLAYER_H);
    run(world, 400, input([1, BUTTONS.right], [2, BUTTONS.right]));
    expect(world.cameraX).toBeGreaterThan(10);
    expect(body(world, 1).x).toBeGreaterThan(20);
  });

  it('never scrolls beyond the level', () => {
    const world = createWorld(level(), [1]);
    run(world, 1200, input([1, BUTTONS.right]));
    expect(world.cameraX).toBeLessThanOrEqual(60 - 16 + 1e-6);
    expect(body(world, 1).x + PLAYER_W).toBeLessThanOrEqual(60 + 1e-6);
  });
});

describe('falls and checkpoints', () => {
  const pitLevel = (restart: LevelData['restart']): LevelData =>
    level({
      solids: [
        { x: 0, y: FLOOR_Y, w: 8, h: 2 },
        { x: 12, y: FLOOR_Y, w: 48, h: 2 },
      ],
      checkpoints: [
        { x: 1, y: FLOOR_Y },
        { x: 14, y: FLOOR_Y },
      ],
      restart,
    });

  it('sends only the faller back to the last checkpoint', () => {
    const world = createWorld(pitLevel('checkpoint'), [1, 2]);
    place(world, 2, 20, FLOOR_Y - PLAYER_H);
    run(world, 30);
    expect(world.checkpoint).toBe(1);
    place(world, 1, 9, FLOOR_Y - PLAYER_H);
    const events = run(world, 120, input([1, BUTTONS.right]));
    // Player 1 may or may not make the pit; force the fall.
    if (!events.some((event) => event.type === 'fell')) {
      place(world, 1, 9, 13);
      events.push(...run(world, 5));
    }
    expect(events).toContainEqual({ type: 'fell', id: 1 });
    expect(body(world, 1).x).toBeGreaterThanOrEqual(13.9);
    expect(body(world, 2).x).toBeGreaterThan(19);
  });

  it('restarts everybody at the start when the level asks for it', () => {
    const world = createWorld(pitLevel('all'), [1, 2]);
    place(world, 2, 20, FLOOR_Y - PLAYER_H);
    run(world, 30);
    place(world, 1, 9, 14.5);
    const events = run(world, 5);
    expect(events).toContainEqual({ type: 'levelRestarted' });
    expect(world.checkpoint).toBe(0);
    expect(body(world, 2).x).toBeLessThan(3);
  });
});

describe('star and gate', () => {
  it('opens the gate with the star and completes the level when everybody is in', () => {
    const world = createWorld(
      level({ star: { x: 12, y: 9 }, gate: { x: 16, y: 8, w: 1.6, h: 2 } }),
      [1, 2],
    );
    place(world, 1, 11.5, FLOOR_Y - PLAYER_H);
    place(world, 2, 12.5, FLOOR_Y - PLAYER_H);
    const events = run(world, 200, input([1, BUTTONS.right], [2, BUTTONS.right]));
    const types = events.map((event) => event.type);
    expect(types).toContain('starTaken');
    expect(types).toContain('gateOpened');
    expect(events.filter((event) => event.type === 'entered')).toHaveLength(2);
    expect(types.at(-1)).toBe('levelComplete');
    expect(world.complete).toBe(true);
  });

  it('drops the star back when its carrier falls', () => {
    const world = createWorld(
      level({
        star: { x: 6, y: 9 },
        solids: [
          { x: 0, y: FLOOR_Y, w: 8, h: 2 },
          { x: 14, y: FLOOR_Y, w: 40, h: 2 },
        ],
        checkpoints: [{ x: 1, y: FLOOR_Y }],
      }),
      [1],
    );
    place(world, 1, 5.5, FLOOR_Y - PLAYER_H);
    const events = run(world, 300, input([1, BUTTONS.right]));
    const types = events.map((event) => event.type);
    expect(types).toContain('starTaken');
    expect(types).toContain('fell');
    expect(types).toContain('starDropped');
    // The faller respawns and may pick the star up again; it must have gone back to its start first.
    expect(types.indexOf('starDropped')).toBeGreaterThan(types.indexOf('starTaken'));
  });
});

describe('ghosts', () => {
  it('neither block nor count', () => {
    const world = createWorld(level(), [1, 2]);
    place(world, 1, 10, FLOOR_Y - PLAYER_H);
    place(world, 2, 10.5, FLOOR_Y - PLAYER_H);
    setGhost(world, 2, true);
    run(world, 60, input([1, BUTTONS.right]));
    expect(body(world, 1).x).toBeGreaterThan(12);
  });
});

describe('determinism', () => {
  function script(tick: number): ReadonlyMap<number, number> {
    const buttons = [BUTTONS.right, BUTTONS.right | BUTTONS.jump, BUTTONS.left, 0];
    return input(
      [1, buttons[Math.floor(tick / 17) % 4] ?? 0],
      [2, buttons[Math.floor(tick / 11) % 4] ?? 0],
      [3, tick % 29 < 14 ? BUTTONS.right : BUTTONS.jump],
    );
  }

  function play(): string {
    const world = createWorld(
      level({ crates: [{ x: 12, y: FLOOR_Y - 1, w: 1, h: 1, weight: 2 }] }),
      [1, 2, 3],
    );
    const events: WorldEvent[] = [];
    for (let tick = 0; tick < 600; tick += 1) events.push(...step(world, script(tick)));
    return JSON.stringify({ bodies: world.bodies, cameraX: world.cameraX, events });
  }

  it('replays the same inputs to exactly the same world', () => {
    expect(play()).toBe(play());
  });
});

describe('level helpers', () => {
  it('uses plain rectangles for terrain', () => {
    const rect: Rect = { x: 0, y: 0, w: 1, h: 1 };
    expect(rect.w).toBe(1);
  });
});
