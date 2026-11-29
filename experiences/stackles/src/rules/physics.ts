// Deterministic cooperative-platformer physics: axis-aligned boxes, fixed step, no randomness and no
// clock. Player bodies are solid to each other; whoever stands on top is carried; a push chain moves
// only when enough players push; the camera edges are walls. All ordering is by body id so the same
// inputs always give the same world (replay tests rely on it).
import { BUTTONS } from '../contracts.js';
import { horizontalIntent } from './input.js';
import {
  ACCEL,
  CAMERA_SPEED,
  COYOTE_STEPS,
  FALL_MARGIN,
  FRICTION,
  GRAVITY,
  JUMP_BUFFER_STEPS,
  JUMP_SPEED,
  MAX_FALL,
  MAX_SPEED,
  PLAYER_H,
  PLAYER_W,
  STAR_SIZE,
  STEP_DT,
  type LevelData,
  type Rect,
} from './level.js';

type Axis = 'x' | 'y';
type Dir = -1 | 1;

const EPS = 1e-7;

export interface Body extends Rect {
  id: number;
  kind: 'player' | 'crate';
  vx: number;
  vy: number;
  grounded: boolean;
  /** Id of the body this one stands on; null when airborne or standing on terrain. */
  support: number | null;
  coyote: number;
  jumpBuffer: number;
  prevJump: boolean;
  /** Crates only: players needed to push it. */
  weight: number;
  /** Disconnected or idle players: they neither block nor count. */
  ghost: boolean;
  /** Player already inside the gate. */
  entered: boolean;
  /** Horizontal intent of the current step. */
  intent: -1 | 0 | 1;
}

export interface World {
  readonly level: LevelData;
  tick: number;
  bodies: Body[];
  cameraX: number;
  checkpoint: number;
  star: { x: number; y: number; heldBy: number | null; delivered: boolean };
  gateOpen: boolean;
  complete: boolean;
  /** Scratch: horizontal displacement of every body in the current step (own, pushed and carried). */
  displacement: Map<number, number>;
}

export type WorldEvent =
  | { type: 'fell'; id: number }
  | { type: 'checkpoint'; index: number }
  | { type: 'starTaken'; id: number }
  | { type: 'starDropped' }
  | { type: 'gateOpened' }
  | { type: 'entered'; id: number }
  | { type: 'levelComplete' }
  | { type: 'levelRestarted' };

/** Crate ids start here so they never collide with player numbers 1-8. */
const CRATE_ID_BASE = 100;

function newBody(partial: Partial<Body> & Rect & { id: number; kind: Body['kind'] }): Body {
  return {
    vx: 0,
    vy: 0,
    grounded: false,
    support: null,
    coyote: 0,
    jumpBuffer: 0,
    prevJump: false,
    weight: 0,
    ghost: false,
    entered: false,
    intent: 0,
    ...partial,
  };
}

function spawnPoint(level: LevelData, checkpoint: number, slot: number): { x: number; y: number } {
  const point = level.checkpoints[checkpoint] ?? level.checkpoints[0] ?? { x: 0, y: 0 };
  return { x: point.x + slot * (PLAYER_W + 0.1), y: point.y - PLAYER_H };
}

/** New world with one player body per id (player numbers 1-8) standing at the start checkpoint. */
export function createWorld(level: LevelData, playerIds: readonly number[]): World {
  const ids = [...playerIds].sort((a, b) => a - b);
  const bodies: Body[] = ids.map((id, slot) =>
    newBody({
      id,
      kind: 'player',
      w: PLAYER_W,
      h: PLAYER_H,
      ...spawnPoint(level, 0, slot),
    }),
  );
  level.crates.forEach((crate, index) => {
    bodies.push(newBody({ ...crate, id: CRATE_ID_BASE + index, kind: 'crate' }));
  });
  return {
    level,
    tick: 0,
    bodies,
    cameraX: 0,
    checkpoint: 0,
    star: { ...level.star, heldBy: null, delivered: false },
    gateOpen: false,
    complete: false,
    displacement: new Map(),
  };
}

const isSolid = (body: Body) => !body.ghost && !body.entered;
const byId = (a: Body, b: Body) => a.id - b.id;

function overlapsAcross(a: Rect, b: Rect, axis: Axis): boolean {
  return axis === 'x'
    ? a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS
    : a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS;
}

function overlaps(a: Rect, b: Rect): boolean {
  return overlapsAcross(a, b, 'x') && overlapsAcross(a, b, 'y');
}

/** Distance from the leading edge of `a` to the facing edge of `r` along `axis` in `dir`. */
function gapTo(a: Rect, r: Rect, axis: Axis, dir: Dir): number {
  if (axis === 'x') return dir > 0 ? r.x - (a.x + a.w) : a.x - (r.x + r.w);
  return dir > 0 ? r.y - (a.y + a.h) : a.y - (r.y + r.h);
}

function shift(body: Body, axis: Axis, amount: number): void {
  if (axis === 'x') body.x += amount;
  else body.y += amount;
}

/**
 * How far `body` can move along `axis` in `dir` (at most `dist`), pushing what is in the way when the
 * rules allow it, and committing the movement when `apply` is true.
 * - x: a chain moves only if the summed weight of crates in it is at most `force` (the number of
 *   players pushing); `force < 0` means "nobody pushes" (sliding or being carried).
 * - y: upward movement pushes whatever rests above; downward movement is blocked by bodies below.
 */
function move(
  world: World,
  body: Body,
  axis: Axis,
  dir: Dir,
  dist: number,
  force: number,
  weight: number,
  apply: boolean,
): number {
  let limit = dist;
  for (const rect of world.level.solids) {
    if (!overlapsAcross(body, rect, axis)) continue;
    const gap = gapTo(body, rect, axis, dir);
    if (gap >= -EPS && gap < limit) limit = Math.max(gap, 0);
  }
  if (axis === 'x' && body.kind === 'player') {
    const left = world.cameraX;
    const right = world.cameraX + world.level.viewWidth;
    const gap = dir > 0 ? right - (body.x + body.w) : body.x - left;
    if (gap < limit) limit = Math.max(gap, 0);
  }

  const blockers: { other: Body; gap: number }[] = [];
  for (const other of world.bodies) {
    if (other === body || !isSolid(other) || !overlapsAcross(body, other, axis)) continue;
    const gap = gapTo(body, other, axis, dir);
    if (gap >= -EPS) blockers.push({ other, gap: Math.max(gap, 0) });
  }
  blockers.sort((a, b) => a.gap - b.gap || a.other.id - b.other.id);

  const pushed: { other: Body; gap: number; weight: number }[] = [];
  for (const { other, gap } of blockers) {
    if (gap >= limit) break;
    const total = axis === 'x' && other.kind === 'crate' ? weight + other.weight : weight;
    const pushable = axis === 'x' ? total <= force : dir < 0;
    if (!pushable) {
      limit = gap;
      break;
    }
    const moved = move(world, other, axis, dir, limit - gap, force, total, false);
    limit = gap + moved;
    pushed.push({ other, gap, weight: total });
  }

  if (apply) {
    for (const { other, gap, weight: total } of pushed) {
      if (gap >= limit) continue;
      move(world, other, axis, dir, limit - gap, force, total, true);
    }
    shift(body, axis, dir * limit);
    if (axis === 'x') {
      world.displacement.set(body.id, (world.displacement.get(body.id) ?? 0) + dir * limit);
    }
  }
  return limit;
}

function touchesAlongX(a: Body, b: Body): boolean {
  if (!overlapsAcross(a, b, 'x')) return false;
  return Math.abs(a.x + a.w - b.x) < EPS * 10 || Math.abs(b.x + b.w - a.x) < EPS * 10;
}

/** Players in one contiguous touching row who all push in `dir`: they add their strength together. */
function pushForce(world: World, start: Body, dir: Dir): number {
  const group = new Set<Body>([start]);
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.pop();
    if (!current) break;
    for (const other of world.bodies) {
      if (group.has(other) || !isSolid(other) || other.kind !== 'player') continue;
      if (other.intent !== dir || !touchesAlongX(current, other)) continue;
      group.add(other);
      queue.push(other);
    }
  }
  return group.size;
}

function supportDepth(world: World, body: Body): number {
  let depth = 0;
  let supportId = body.support;
  while (supportId !== null && depth < 32) {
    const below = world.bodies.find((candidate) => candidate.id === supportId);
    supportId = below ? below.support : null;
    depth += 1;
  }
  return depth;
}

/** The body directly below `body`, if it stands on one (terrain gives null). */
function findSupport(world: World, body: Body): number | null {
  let found: Body | undefined;
  for (const other of world.bodies) {
    if (other === body || !isSolid(other) || !overlapsAcross(body, other, 'y')) continue;
    if (Math.abs(other.y - (body.y + body.h)) < EPS * 10 && (!found || other.id < found.id)) {
      found = other;
    }
  }
  return found ? found.id : null;
}

function placeAtCheckpoint(world: World, body: Body, slot: number): void {
  const spawn = spawnPoint(world.level, world.checkpoint, slot);
  body.x = spawn.x;
  body.y = spawn.y;
  body.vx = 0;
  body.vy = 0;
  body.grounded = false;
  body.support = null;
}

function dropStar(world: World, events: WorldEvent[]): void {
  if (world.star.heldBy === null) return;
  world.star = { ...world.level.star, heldBy: null, delivered: false };
  events.push({ type: 'starDropped' });
}

function activePlayers(world: World): Body[] {
  return world.bodies.filter((body) => body.kind === 'player' && !body.ghost);
}

function restartAll(world: World, events: WorldEvent[]): void {
  world.checkpoint = 0;
  world.gateOpen = false;
  world.complete = false;
  world.star = { ...world.level.star, heldBy: null, delivered: false };
  const players = world.bodies.filter((body) => body.kind === 'player').sort(byId);
  players.forEach((player, slot) => {
    player.entered = false;
    placeAtCheckpoint(world, player, slot);
  });
  world.level.crates.forEach((crate, index) => {
    const body = world.bodies.find((candidate) => candidate.id === CRATE_ID_BASE + index);
    if (body) Object.assign(body, { x: crate.x, y: crate.y, vx: 0, vy: 0, grounded: false });
  });
  events.push({ type: 'levelRestarted' });
}

function updateCamera(world: World): void {
  const players = activePlayers(world).filter((player) => !player.entered);
  if (players.length === 0) return;
  const view = world.level.viewWidth;
  const centre = players.reduce((sum, player) => sum + player.x + player.w / 2, 0) / players.length;
  const target = Math.min(Math.max(centre - view / 2, 0), Math.max(world.level.width - view, 0));
  const maxStep = CAMERA_SPEED * STEP_DT;
  let next = world.cameraX + Math.min(Math.max(target - world.cameraX, -maxStep), maxStep);
  // Keep every player inside the window: the camera never leaves anyone behind.
  const lowest = Math.max(...players.map((player) => player.x + player.w)) - view;
  const highest = Math.min(...players.map((player) => player.x));
  if (lowest <= highest) next = Math.min(Math.max(next, lowest), highest);
  world.cameraX = Math.min(Math.max(next, 0), Math.max(world.level.width - view, 0));
}

function updateObjectives(world: World, events: WorldEvent[]): void {
  const { star, level } = world;
  const starBox: Rect = { x: star.x, y: star.y, w: STAR_SIZE, h: STAR_SIZE };
  const players = activePlayers(world).filter((player) => !player.entered);
  if (!star.delivered && star.heldBy === null) {
    const taker = players.find((player) => overlaps(player, starBox));
    if (taker) {
      star.heldBy = taker.id;
      events.push({ type: 'starTaken', id: taker.id });
    }
  }
  if (star.heldBy !== null && !star.delivered) {
    const holder = world.bodies.find((body) => body.id === star.heldBy);
    if (!holder || holder.ghost || holder.entered) {
      dropStar(world, events);
    } else {
      star.x = holder.x + (holder.w - STAR_SIZE) / 2;
      star.y = holder.y - STAR_SIZE;
      if (overlaps(holder, level.gate)) {
        star.delivered = true;
        star.heldBy = null;
        world.gateOpen = true;
        events.push({ type: 'gateOpened' });
      }
    }
  }
  if (world.gateOpen) {
    for (const player of players) {
      if (!overlaps(player, level.gate)) continue;
      player.entered = true;
      events.push({ type: 'entered', id: player.id });
    }
    const remaining = activePlayers(world).filter((player) => !player.entered);
    if (!world.complete && remaining.length === 0 && activePlayers(world).length > 0) {
      world.complete = true;
      events.push({ type: 'levelComplete' });
    }
  }
}

function updateCheckpointsAndFalls(world: World, events: WorldEvent[]): void {
  const players = activePlayers(world).filter((player) => !player.entered);
  world.level.checkpoints.forEach((point, index) => {
    if (index <= world.checkpoint) return;
    if (players.some((player) => player.x + player.w / 2 >= point.x)) {
      world.checkpoint = index;
      events.push({ type: 'checkpoint', index });
    }
  });
  const fallLine = world.level.height + FALL_MARGIN;
  const fallen = players.filter((player) => player.y > fallLine).sort(byId);
  if (fallen.length === 0) return;
  for (const player of fallen) events.push({ type: 'fell', id: player.id });
  if (fallen.some((player) => player.id === world.star.heldBy)) dropStar(world, events);
  if (world.level.restart === 'all') {
    restartAll(world, events);
    return;
  }
  const slots = world.bodies.filter((body) => body.kind === 'player').sort(byId);
  for (const player of fallen) placeAtCheckpoint(world, player, slots.indexOf(player));
}

/** Adds a player body at the current checkpoint (a player who joined mid-level). */
export function addPlayer(world: World, id: number): void {
  if (world.bodies.some((candidate) => candidate.id === id && candidate.kind === 'player')) return;
  const slot = world.bodies.filter((candidate) => candidate.kind === 'player').length;
  const player = newBody({ id, kind: 'player', x: 0, y: 0, w: PLAYER_W, h: PLAYER_H });
  placeAtCheckpoint(world, player, slot);
  world.bodies.push(player);
  world.bodies.sort(byId);
}

/** Removes a player body for good (left the room). The star goes back if they held it. */
export function removePlayer(world: World, id: number): WorldEvent[] {
  const events: WorldEvent[] = [];
  if (world.star.heldBy === id) dropStar(world, events);
  world.bodies = world.bodies.filter((body) => !(body.id === id && body.kind === 'player'));
  return events;
}

/** Marks a player as ghost (disconnected or idle). Coming back puts them at the current checkpoint. */
export function setGhost(world: World, id: number, ghost: boolean): void {
  const body = world.bodies.find((candidate) => candidate.id === id && candidate.kind === 'player');
  if (!body) return;
  const wasGhost = body.ghost;
  body.ghost = ghost;
  body.intent = 0;
  body.vx = 0;
  body.vy = 0;
  body.support = null;
  body.grounded = false;
  body.prevJump = false;
  body.jumpBuffer = 0;
  if (wasGhost && !ghost && !body.entered) {
    const slot = world.bodies.filter((other) => other.kind === 'player').indexOf(body);
    placeAtCheckpoint(world, body, slot);
  }
}

/** Advances the world one fixed step. `inputs` maps player id to its button bitmask. */
export function step(world: World, inputs: ReadonlyMap<number, number>): WorldEvent[] {
  const events: WorldEvent[] = [];
  if (world.complete) return events;
  world.tick += 1;
  world.displacement.clear();
  world.bodies.sort(byId);
  const players = world.bodies.filter((body) => body.kind === 'player' && isSolid(body));

  // 1. Intent, horizontal speed, jump (coyote time and jump buffer hide latency).
  for (const player of players) {
    const mask = inputs.get(player.id) ?? 0;
    player.intent = horizontalIntent(mask);
    const target = player.intent * MAX_SPEED;
    const rate = (player.intent === 0 ? FRICTION : ACCEL) * STEP_DT;
    player.vx += Math.min(Math.max(target - player.vx, -rate), rate);
    const jumpDown = (mask & BUTTONS.jump) !== 0;
    if (jumpDown && !player.prevJump) player.jumpBuffer = JUMP_BUFFER_STEPS;
    player.prevJump = jumpDown;
    if (player.grounded) player.coyote = COYOTE_STEPS;
    else if (player.coyote > 0) player.coyote -= 1;
    if (player.jumpBuffer > 0 && (player.grounded || player.coyote > 0)) {
      player.vy = -JUMP_SPEED;
      player.jumpBuffer = 0;
      player.coyote = 0;
      player.grounded = false;
      player.support = null;
    } else if (player.jumpBuffer > 0) {
      player.jumpBuffer -= 1;
    }
  }
  for (const body of world.bodies) {
    if (isSolid(body)) body.vy = Math.min(body.vy + GRAVITY * STEP_DT, MAX_FALL);
  }

  // 2. Own horizontal movement, in id order, minus what pushing already moved this step.
  for (const player of players) {
    const wanted = player.vx * STEP_DT - (world.displacement.get(player.id) ?? 0);
    if (Math.abs(wanted) < EPS || Math.sign(wanted) !== Math.sign(player.vx)) continue;
    const dir: Dir = wanted > 0 ? 1 : -1;
    const force = player.intent === dir ? pushForce(world, player, dir) : -1;
    const moved = move(world, player, 'x', dir, Math.abs(wanted), force, 0, true);
    if (moved < Math.abs(wanted) - EPS) player.vx = 0;
  }

  // 3. Carry: whoever stands on a body inherits its horizontal displacement (supports first).
  const riders = world.bodies
    .filter((body) => isSolid(body) && body.grounded && body.support !== null)
    .sort((a, b) => supportDepth(world, a) - supportDepth(world, b) || a.id - b.id);
  for (const rider of riders) {
    const shift = world.displacement.get(rider.support ?? -1) ?? 0;
    if (Math.abs(shift) < EPS) continue;
    move(world, rider, 'x', shift > 0 ? 1 : -1, Math.abs(shift), -1, 0, true);
  }

  // 4. Vertical movement, lowest bodies first so supports move before the ones above them.
  const vertical = world.bodies
    .filter(isSolid)
    .sort((a, b) => b.y + b.h - (a.y + a.h) || a.id - b.id);
  for (const body of vertical) {
    const dy = body.vy * STEP_DT;
    const dir: Dir = dy > 0 ? 1 : -1;
    const moved = move(world, body, 'y', dir, Math.abs(dy), 0, 0, true);
    const blocked = moved < Math.abs(dy) - EPS;
    if (blocked) body.vy = 0;
    if (dir > 0 && blocked) {
      body.grounded = true;
      body.support = findSupport(world, body);
    } else {
      body.grounded = false;
      body.support = null;
    }
  }

  updateCamera(world);
  updateObjectives(world, events);
  updateCheckpointsAndFalls(world, events);
  return events;
}
