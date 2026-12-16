// Fire x Water physics (GDD §5.1–5.4): one deterministic 60 Hz step of both characters, the pools, the gems and doors,
// the devices and the movers. Adapted from Stackles' platformer (`experiences/stackles/src/rules/physics.ts`):
// axis-aligned boxes moved one axis at a time, coyote time and a jump buffer. Units are tiles and tiles per second,
// with y pointing down. No randomness, no clock and a fixed order (Fire before Water, everything else in level order),
// so the same inputs always give the same world. Hearts, respawns, the clock and the phases are the game's
// (`game.ts`). Pure: no timers, DOM or I/O.
import {
  BODY_H,
  BODY_W,
  ELEMENTS,
  GRID_H,
  GRID_W,
  TICKS_PER_SECOND,
  type DeathCause,
  type Element,
  type Pool,
  type RespawnChoice,
} from '../contracts.js';
import type { StepInput } from './input.js';
import {
  gemTotals,
  isPoolTile,
  poolAt,
  tileAt,
  TILES,
  type Box,
  type Cell,
  type Level,
} from './level.js';
import { spawnTopLeft } from './state.js';

// ---------------------------------------------------------------------------------------------------------------
// Constants (GDD §5.1; starting values, tuned in playtests, O1).

/** Seconds per simulation step. */
export const STEP_DT = 1 / TICKS_PER_SECOND;
/** Running speed, tiles/s. */
export const MAX_SPEED = 6;
/** Speeding up, or turning, while a direction is held: tiles/s². */
export const ACCEL = 40;
/** Slowing down with no direction held: tiles/s². */
export const FRICTION = 50;
export const GRAVITY = 60;
/**
 * Take-off speed, tiles/s. With gravity applied from the take-off step, the feet rise 171/60 = 2.85 tiles: a ledge
 * 2 tiles above the ground is in reach, one 3 tiles above is not.
 */
export const JUMP_SPEED = 19;
export const MAX_FALL = 20;
/** Steps after walking off a ledge in which a jump is still allowed (≈ 83 ms). */
export const COYOTE_STEPS = 5;
/** Steps a jump press waits for the ground (100 ms). */
export const JUMP_BUFFER_STEPS = 6;
/** Steps a dead character stays away before it reappears (1.5 s). */
export const RESPAWN_STEPS = 90;
/** A pool tile is floor sunk this deep: solid in its lower part, liquid above it up to the top of the cell. */
export const POOL_DEPTH = 0.5;
/** A walking character climbs a ledge up to this high without jumping: out of a pool and back onto the floor. */
export const STEP_UP = POOL_DEPTH;
/** Side of a gem's pickup box, centred in its cell. */
export const GEM_SIZE = 0.6;
/** A respawn at the safe spot comes back at least this far from where the character fell, in tiles (GDD §5.5). */
export const SAFE_SPOT_DISTANCE = 3;
/** Spots of a ground trail are at least this far apart, in tiles. */
const TRAIL_SPACING = 0.5;
/** The most spots a ground trail keeps, the oldest dropped first: about 16 tiles of path. */
const TRAIL_LENGTH = 32;

/** Tolerance for comparing positions that come out of the same sums. */
const EPS = 1e-7;
/** A body this close above a surface stands on it. */
const CONTACT = 1e-4;

type Axis = 'x' | 'y';
type Dir = -1 | 1;

// ---------------------------------------------------------------------------------------------------------------
// World.

export interface Character {
  /** Top-left corner of the body box (`BODY_W` × `BODY_H`), in tiles. */
  x: number;
  y: number;
  /** Velocity in tiles/s. */
  vx: number;
  vy: number;
  /** Where it looks: the last horizontal input; 1 at the spawn. */
  facing: -1 | 1;
  /** Stood on something at the end of the last step. */
  grounded: boolean;
  /** Steps left in which a jump is still allowed after leaving the ground. */
  coyote: number;
  /** Steps left in which a jump press waits for the ground. */
  jumpBuffer: number;
  alive: boolean;
  /** Steps left until the respawn while dead (counted down by `game.ts`); 0 while alive. */
  respawnSteps: number;
}

export interface MoverPosition {
  /** Top-left corner of the mover's box, in tiles. */
  x: number;
  y: number;
}

/** Everything a step changes. The level itself never changes and is passed alongside. */
export interface World {
  characters: Record<Element, Character>;
  /** One per device in level order: a lever on, or a hold button pressed. */
  devices: boolean[];
  /** One per mover in level order. */
  movers: MoverPosition[];
  /** One per gem in level order: collected. */
  gems: boolean[];
  /** Each door is open once its element has collected all its gems (at once when it has none). */
  doorsOpen: Record<Element, boolean>;
  /**
   * Each character's ground trail, oldest first: spots where it stood alive on the level's own ground (tiles, a pool's
   * floor that does not kill it included, never a mover), `TRAIL_SPACING` apart at least. A respawn at the safe spot
   * picks from it (GDD §5.5). It starts with the spawn, or with the spot of the last respawn.
   */
  groundTrail: Record<Element, MoverPosition[]>;
}

export type WorldEvent =
  | { type: 'died'; element: Element; cause: DeathCause }
  | {
      type: 'gemCollected';
      element: Element;
      gemIndex: number;
      /** Gems of `element` collected so far, this one included. */
      collected: number;
      total: number;
    }
  | { type: 'doorOpened'; element: Element }
  | { type: 'deviceChanged'; deviceIndex: number; active: boolean };

/** Which characters each pool kills (GDD §5.2): Fire is safe in lava, Water in water, and acid kills both. */
export function poolKills(pool: Pool, element: Element): boolean {
  if (pool === 'acid') return true;
  return pool === 'lava' ? element === 'water' : element === 'fire';
}

// ---------------------------------------------------------------------------------------------------------------
// Boxes.

export function bodyBox(character: Pick<Character, 'x' | 'y'>): Box {
  return { x: character.x, y: character.y, w: BODY_W, h: BODY_H };
}

function cellBox([x, y]: Cell): Box {
  return { x, y, w: 1, h: 1 };
}

/** A gem's pickup box, centred in its cell. */
export function gemBox([x, y]: Cell): Box {
  const inset = (1 - GEM_SIZE) / 2;
  return { x: x + inset, y: y + inset, w: GEM_SIZE, h: GEM_SIZE };
}

/** A door: 1 × 2 tiles, `at` being its lower cell. */
export function doorBox([x, y]: Cell): Box {
  return { x, y: y - 1, w: 1, h: 2 };
}

/** The liquid of a pool cell: the top of the cell down to the sunk floor. */
export function liquidBox(x: number, y: number): Box {
  return { x, y, w: 1, h: POOL_DEPTH };
}

export function moverBox(level: Level, world: World, index: number): Box {
  const position = world.movers[index];
  const size = level.movers[index]?.size;
  if (!position || !size) throw new RangeError(`no mover ${String(index)}`);
  return { x: position.x, y: position.y, w: size[0], h: size[1] };
}

/** Overlap on the axis other than `axis`: the boxes can meet when one moves along `axis`. */
function overlapsAcross(a: Box, b: Box, axis: Axis): boolean {
  return axis === 'x'
    ? a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS
    : a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS;
}

/** The boxes share some area (touching edges do not count). */
export function overlaps(a: Box, b: Box): boolean {
  return overlapsAcross(a, b, 'x') && overlapsAcross(a, b, 'y');
}

/** Distance from the leading edge of `a` to the facing edge of `r` along `axis` in `dir`. */
function gapTo(a: Box, r: Box, axis: Axis, dir: Dir): number {
  if (axis === 'x') return dir > 0 ? r.x - (a.x + a.w) : a.x - (r.x + r.w);
  return dir > 0 ? r.y - (a.y + a.h) : a.y - (r.y + r.h);
}

/**
 * How far `body` can move along `axis` in `dir`, at most `dist` and never less than 0, before it meets a grid edge, a
 * solid tile, a pool's sunk floor, the top of a one-way platform (moving down only) or a mover other than
 * `skipMover`. Boxes it already overlaps do not block it, so nothing ever sticks. Characters never block each other.
 */
function sweep(
  level: Level,
  world: World,
  body: Box,
  axis: Axis,
  dir: Dir,
  dist: number,
  skipMover = -1,
): number {
  let limit = dist;
  const block = (r: Box) => {
    if (!overlapsAcross(body, r, axis)) return;
    const gap = gapTo(body, r, axis, dir);
    if (gap >= -EPS && gap < limit) limit = Math.max(gap, 0);
  };

  // The grid edges are solid.
  const edge =
    axis === 'x'
      ? dir > 0
        ? GRID_W - (body.x + body.w)
        : body.x
      : dir > 0
        ? GRID_H - (body.y + body.h)
        : body.y;
  if (edge < limit) limit = Math.max(edge, 0);

  // Tiles around the swept box.
  const dx = axis === 'x' ? dir * dist : 0;
  const dy = axis === 'y' ? dir * dist : 0;
  const x0 = Math.max(Math.floor(Math.min(body.x, body.x + dx)) - 1, 0);
  const x1 = Math.min(Math.floor(Math.max(body.x + body.w, body.x + body.w + dx)) + 1, GRID_W - 1);
  const y0 = Math.max(Math.floor(Math.min(body.y, body.y + dy)) - 1, 0);
  const y1 = Math.min(Math.floor(Math.max(body.y + body.h, body.y + body.h + dy)) + 1, GRID_H - 1);
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const tile = tileAt(level, x, y);
      if (tile === TILES.solid) block({ x, y, w: 1, h: 1 });
      else if (isPoolTile(tile)) block({ x, y: y + POOL_DEPTH, w: 1, h: 1 - POOL_DEPTH });
      // A one-way platform is its top edge, met only from above: a body whose feet are below it passes.
      else if (tile === TILES.oneWay && axis === 'y' && dir > 0) block({ x, y, w: 1, h: 0 });
    }
  }

  for (let index = 0; index < world.movers.length; index += 1) {
    if (index !== skipMover) block(moverBox(level, world, index));
  }
  return limit;
}

// ---------------------------------------------------------------------------------------------------------------
// Setup.

/** Whether a body rests on something right below it. */
function standsOnSomething(level: Level, world: World, character: Character): boolean {
  return sweep(level, world, bodyBox(character), 'y', 1, CONTACT) < CONTACT - EPS;
}

/** Whether a body rests on the level's own ground: tiles, a pool's floor or the grid's edge, a mover not counted. */
function standsOnGround(level: Level, world: World, character: Character): boolean {
  const withoutMovers: World = { ...world, movers: [] };
  return sweep(level, withoutMovers, bodyBox(character), 'y', 1, CONTACT) < CONTACT - EPS;
}

/** A character standing at its own spawn, alive and at rest, facing right. */
function spawnCharacter(level: Level, element: Element): Character {
  const [x, y] = spawnTopLeft(level.spawns[element]);
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    facing: 1,
    grounded: false,
    coyote: 0,
    jumpBuffer: 0,
    alive: true,
    respawnSteps: 0,
  };
}

/** A level at rest: both characters at their spawns, devices off, movers at `from`, no gem collected. */
export function createWorld(level: Level): World {
  const totals = gemTotals(level);
  const world: World = {
    characters: { fire: spawnCharacter(level, 'fire'), water: spawnCharacter(level, 'water') },
    devices: level.devices.map(() => false),
    movers: level.movers.map((mover) => ({ x: mover.from[0], y: mover.from[1] })),
    gems: level.gems.map(() => false),
    doorsOpen: { fire: totals.fire === 0, water: totals.water === 0 },
    groundTrail: { fire: [], water: [] },
  };
  for (const element of ELEMENTS) {
    const character = world.characters[element];
    character.grounded = standsOnSomething(level, world, character);
    world.groundTrail[element] = [{ x: character.x, y: character.y }];
  }
  return world;
}

/** Straight-line distance between two top-left corners, in tiles. */
function distance(a: MoverPosition, b: MoverPosition): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Adds where a character stands to its ground trail, unless it is still next to the newest spot. */
function markGround(world: World, element: Element, character: Character): void {
  const trail = world.groundTrail[element];
  const newest = trail.at(-1);
  if (newest !== undefined && distance(newest, character) < TRAIL_SPACING) return;
  trail.push({ x: character.x, y: character.y });
  if (trail.length > TRAIL_LENGTH) trail.shift();
}

/**
 * The spot of `trail` where a respawn at the safe spot puts a character that fell at `fell`: the newest one at least
 * `SAFE_SPOT_DISTANCE` away, or the farthest when none is. A spot a mover covers never counts; -1 when they all are.
 */
function safeSpotIndex(
  level: Level,
  world: World,
  trail: readonly MoverPosition[],
  fell: MoverPosition,
): number {
  let farthest = -1;
  let farthestAway = 0;
  for (let index = trail.length - 1; index >= 0; index -= 1) {
    const spot = trail[index];
    if (spot === undefined) continue;
    const covered = world.movers.some((_, mover) =>
      overlaps(bodyBox(spot), moverBox(level, world, mover)),
    );
    if (covered) continue;
    const away = distance(spot, fell);
    if (away >= SAFE_SPOT_DISTANCE - EPS) return index;
    if (farthest < 0 || away > farthestAway) {
      farthest = index;
      farthestAway = away;
    }
  }
  return farthest;
}

/**
 * Puts a dead character back, alive and at rest (GDD §5.5): at its own spawn, or with `safe-spot` on its ground trail,
 * a few tiles back from where it fell and still facing the way it did. Movers covering every spot of the trail send it
 * to its spawn instead, so it never comes back inside a platform or gate. The trail then ends where it came back.
 * Nothing else in the world changes.
 */
export function respawn(
  level: Level,
  world: World,
  element: Element,
  at: RespawnChoice = 'start',
): void {
  const character = world.characters[element];
  const fell = { x: character.x, y: character.y };
  const facing = character.facing;
  Object.assign(character, spawnCharacter(level, element));
  const trail = world.groundTrail[element];
  const index = at === 'safe-spot' ? safeSpotIndex(level, world, trail, fell) : -1;
  const spot = trail[index];
  if (spot !== undefined) {
    character.x = spot.x;
    character.y = spot.y;
    character.facing = facing;
    trail.splice(index + 1);
  } else {
    world.groundTrail[element] = [{ x: character.x, y: character.y }];
  }
  character.grounded = standsOnSomething(level, world, character);
}

/** Gems of `element` collected so far. */
export function gemsCollected(level: Level, world: World, element: Element): number {
  let count = 0;
  level.gems.forEach((gem, index) => {
    if (gem.element === element && world.gems[index] === true) count += 1;
  });
  return count;
}

/** The character is alive, its door is open and the centre of its body is inside the door (GDD §5.6). */
export function inOpenDoor(level: Level, world: World, element: Element): boolean {
  const character = world.characters[element];
  if (!character.alive || !world.doorsOpen[element]) return false;
  const door = doorBox(level.doors[element]);
  const centreX = character.x + BODY_W / 2;
  const centreY = character.y + BODY_H / 2;
  return (
    centreX >= door.x &&
    centreX <= door.x + door.w &&
    centreY >= door.y &&
    centreY <= door.y + door.h
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Characters.

/**
 * Horizontal movement. A grounded character that walks into a ledge no higher than `STEP_UP` climbs it (lift, move,
 * drop): that is how it walks out of a pool onto the floor beside it.
 */
function moveX(level: Level, world: World, character: Character, dx: number): void {
  if (Math.abs(dx) < EPS) return;
  const dir: Dir = dx > 0 ? 1 : -1;
  const wanted = Math.abs(dx);
  const moved = sweep(level, world, bodyBox(character), 'x', dir, wanted);
  if (moved < wanted - EPS && character.grounded) {
    const from: Box = { ...bodyBox(character), x: character.x + dir * moved };
    const lift = sweep(level, world, from, 'y', -1, STEP_UP);
    const lifted: Box = { ...from, y: from.y - lift };
    const further = sweep(level, world, lifted, 'x', dir, wanted - moved);
    if (further > EPS) {
      const across: Box = { ...lifted, x: lifted.x + dir * further };
      const drop = sweep(level, world, across, 'y', 1, lift);
      character.x = across.x;
      character.y = across.y + drop;
      if (further < wanted - moved - EPS) character.vx = 0;
      return;
    }
  }
  character.x += dir * moved;
  if (moved < wanted - EPS) character.vx = 0;
}

/** Vertical movement: landing makes the character grounded; a ceiling stops the rise. */
function moveY(level: Level, world: World, character: Character, dy: number): void {
  const dir: Dir = dy > 0 ? 1 : -1;
  const wanted = Math.abs(dy);
  const moved = sweep(level, world, bodyBox(character), 'y', dir, wanted);
  character.y += dir * moved;
  const blocked = moved < wanted - EPS;
  if (blocked) character.vy = 0;
  character.grounded = dir > 0 && blocked;
}

/** Input, speed and jump (coyote time and the jump buffer hide the phone's latency), then the move. */
function stepCharacter(level: Level, world: World, character: Character, input: StepInput): void {
  const target = input.intent * MAX_SPEED;
  const rate = (input.intent === 0 ? FRICTION : ACCEL) * STEP_DT;
  character.vx += Math.min(Math.max(target - character.vx, -rate), rate);
  if (input.intent !== 0) character.facing = input.intent;

  if (input.jump) character.jumpBuffer = JUMP_BUFFER_STEPS;
  if (character.grounded) character.coyote = COYOTE_STEPS;
  else if (character.coyote > 0) character.coyote -= 1;
  if (character.jumpBuffer > 0 && (character.grounded || character.coyote > 0)) {
    character.vy = -JUMP_SPEED;
    character.jumpBuffer = 0;
    character.coyote = 0;
    character.grounded = false;
  } else if (character.jumpBuffer > 0) {
    character.jumpBuffer -= 1;
  }
  character.vy = Math.min(character.vy + GRAVITY * STEP_DT, MAX_FALL);

  moveX(level, world, character, character.vx * STEP_DT);
  moveY(level, world, character, character.vy * STEP_DT);
}

function kill(character: Character): void {
  character.alive = false;
  character.vx = 0;
  character.vy = 0;
  character.grounded = false;
  character.coyote = 0;
  character.jumpBuffer = 0;
  character.respawnSteps = RESPAWN_STEPS;
}

/** The liquid that kills `element` and that its body touches, if any (the first in row order). */
function deadlyLiquidTouched(level: Level, element: Element, body: Box): Pool | null {
  for (let y = Math.floor(body.y); y <= Math.floor(body.y + body.h); y += 1) {
    for (let x = Math.floor(body.x); x <= Math.floor(body.x + body.w); x += 1) {
      const pool = poolAt(level, x, y);
      if (pool !== null && poolKills(pool, element) && overlaps(body, liquidBox(x, y))) return pool;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Gems, devices and movers.

function collectGems(level: Level, world: World, events: WorldEvent[]): void {
  const totals = gemTotals(level);
  level.gems.forEach((gem, index) => {
    if (world.gems[index] === true) return;
    // Only the gem's own element collects it; the other character passes through.
    const character = world.characters[gem.element];
    if (!character.alive || !overlaps(bodyBox(character), gemBox(gem.at))) return;
    world.gems[index] = true;
    const collected = gemsCollected(level, world, gem.element);
    const total = totals[gem.element];
    events.push({ type: 'gemCollected', element: gem.element, gemIndex: index, collected, total });
    if (collected === total && !world.doorsOpen[gem.element]) {
      world.doorsOpen[gem.element] = true;
      events.push({ type: 'doorOpened', element: gem.element });
    }
  });
}

/**
 * A lever toggles once in a step in which a live character overlapping it pressed Action (both pressing at once
 * still toggle it once). A hold button is active while a live character stands on it.
 */
function updateDevices(
  level: Level,
  world: World,
  inputs: Readonly<Record<Element, StepInput>>,
  events: WorldEvent[],
): void {
  level.devices.forEach((device, index) => {
    const box = cellBox(device.at);
    const was = world.devices[index] === true;
    const touching = (element: Element) => {
      const character = world.characters[element];
      return character.alive && overlaps(bodyBox(character), box);
    };
    const active =
      device.kind === 'lever'
        ? ELEMENTS.some((element) => inputs[element].action && touching(element))
          ? !was
          : was
        : ELEMENTS.some((element) => touching(element) && world.characters[element].grounded);
    if (active === was) return;
    world.devices[index] = active;
    events.push({ type: 'deviceChanged', deviceIndex: index, active });
  });
}

/** A live character standing on top of `box`, not jumping off it. */
function ridesOn(character: Character, box: Box): boolean {
  const body = bodyBox(character);
  return (
    character.alive &&
    character.vy >= 0 &&
    Math.abs(body.y + body.h - box.y) < CONTACT &&
    overlapsAcross(body, box, 'y')
  );
}

/**
 * Moves mover `index` up to `dist` along `axis` and returns how far it went. It never crushes and never shoves: a
 * live character in its way stops it, except that a rising mover lifts what is above it as far as that can go up.
 * Riders go along: a mover moving sideways or down carries the characters standing on it.
 */
function moveMover(
  level: Level,
  world: World,
  index: number,
  axis: Axis,
  dir: Dir,
  dist: number,
): number {
  const box = moverBox(level, world, index);
  const rising = axis === 'y' && dir < 0;
  const riders: Character[] = [];
  const lifted: { character: Character; gap: number }[] = [];
  let allowed = dist;
  for (const element of ELEMENTS) {
    const character = world.characters[element];
    if (!character.alive) continue;
    if (ridesOn(character, box)) riders.push(character);
    const body = bodyBox(character);
    if (!overlapsAcross(box, body, axis)) continue;
    const gap = gapTo(box, body, axis, dir);
    if (gap < -EPS || gap >= allowed) continue;
    if (rising) {
      const room = sweep(level, world, body, 'y', -1, allowed - Math.max(gap, 0), index);
      allowed = Math.min(allowed, Math.max(gap, 0) + room);
      lifted.push({ character, gap: Math.max(gap, 0) });
    } else {
      allowed = Math.max(gap, 0);
    }
  }
  if (allowed <= EPS) return 0;

  const position = world.movers[index];
  if (!position) return 0;
  position[axis] += dir * allowed;
  if (rising) {
    for (const { character, gap } of lifted) {
      const push = allowed - gap;
      if (push <= EPS) continue;
      character.y -= push;
      character.vy = 0;
      character.grounded = true;
    }
  } else {
    for (const character of riders) {
      const carried = sweep(level, world, bodyBox(character), axis, dir, allowed);
      character[axis] += dir * carried;
    }
  }
  return allowed;
}

/** Each mover heads for `to` while any of its devices is active and for `from` when none is, at its speed. */
function stepMovers(level: Level, world: World): void {
  level.movers.forEach((mover, index) => {
    const position = world.movers[index];
    if (!position) return;
    const active = mover.triggeredBy.some((id) => {
      const device = level.devices.findIndex((candidate) => candidate.id === id);
      return world.devices[device] === true;
    });
    const [targetX, targetY] = active ? mover.to : mover.from;
    let budget = mover.speed * STEP_DT;
    // A straight path changes one coordinate only; x first keeps the order fixed for any level.
    for (const [axis, target] of [
      ['x', targetX],
      ['y', targetY],
    ] as const) {
      const delta = target - position[axis];
      if (Math.abs(delta) <= EPS) {
        position[axis] = target;
        continue;
      }
      const wanted = Math.min(Math.abs(delta), budget);
      const moved = moveMover(level, world, index, axis, delta > 0 ? 1 : -1, wanted);
      // Land exactly on the end of the path, so rounding never accumulates.
      if (moved >= Math.abs(delta) - EPS) position[axis] = target;
      budget -= moved;
      if (moved < wanted - EPS || budget <= EPS) return;
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------
// The step.

/**
 * Advances the world one fixed step (1/60 s), in this order: each live character moves (Fire, then Water; the dead
 * ignore their input); a character touching a liquid that kills it dies, and one standing safe on the level's ground
 * adds the spot to its ground trail; live characters collect their own gems and doors open; levers and buttons update;
 * movers move. Returns what happened, in that order.
 */
export function stepWorld(
  level: Level,
  world: World,
  inputs: Readonly<Record<Element, StepInput>>,
): WorldEvent[] {
  const events: WorldEvent[] = [];
  for (const element of ELEMENTS) {
    const character = world.characters[element];
    if (character.alive) stepCharacter(level, world, character, inputs[element]);
  }
  for (const element of ELEMENTS) {
    const character = world.characters[element];
    if (!character.alive) continue;
    const cause = deadlyLiquidTouched(level, element, bodyBox(character));
    if (cause === null) {
      // Alive and out of any liquid that kills it: the ground trail a respawn at the safe spot picks from.
      if (standsOnGround(level, world, character)) markGround(world, element, character);
      continue;
    }
    kill(character);
    events.push({ type: 'died', element, cause });
  }
  collectGems(level, world, events);
  updateDevices(level, world, inputs, events);
  stepMovers(level, world);
  return events;
}
