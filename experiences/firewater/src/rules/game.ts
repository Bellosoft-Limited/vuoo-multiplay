// Fire x Water game (GDD §2–§5, §10): seats and presence, input acceptance, phases, countdown, hearts and respawns,
// the clock, the outcome, unlocking and the clears of the room session, on top of the physics step (`physics.ts`).
// Every rule lives here: the server adapter only hands over the platform's presence notices and the commands, runs the
// loop and publishes. Each function changes the game and returns what it caused (the domain events the server emits
// and the notices it publishes at once), or a refusal (`COMMAND_NOT_ALLOWED`). Pure: no timers, DOM or I/O.
import {
  ELEMENTS,
  FIREWATER_EVENTS,
  GRID_H,
  GRID_W,
  INPUT_PHASES,
  MAX_HEARTS,
  MAX_TIME_LIMIT_SECONDS,
  MIN_HEARTS,
  MIN_TIME_LIMIT_SECONDS,
  DEFAULT_TIME_LIMIT_SECONDS,
  RESPAWN_CHOICES,
  SUBTILE,
  TICKS_PER_SECOND,
  type CharacterWire,
  type ClearWire,
  type DoorOpenedPayload,
  type Element,
  type FailReason,
  type FirewaterPublicState,
  type GemCollectedPayload,
  type InputSetPayload,
  type LevelClearedPayload,
  type LevelFailedPayload,
  type LevelStartedPayload,
  type OutcomeWire,
  type Phase,
  type PlayerDiedPayload,
  type RespawnChoice,
  type RoleWire,
} from '../contracts.js';
import {
  consumeLatch,
  createLatch,
  latchButtons,
  noInput,
  resetLatch,
  type InputLatch,
  type StepInput,
} from './input.js';
import type { Level } from './level.js';
import {
  createWorld,
  gemsCollected,
  inOpenDoor,
  respawn,
  stepWorld,
  type World,
} from './physics.js';
import { stepsToMs, toWire } from './state.js';

/** The 3-2-1 before "go" and before resuming a pause (GDD §3). */
export const COUNTDOWN_STEPS = 3 * TICKS_PER_SECOND;

export interface GameSetup {
  /** The levels in play order: the room's level set (built-in or custom, GDD §9). */
  levels: readonly Level[];
  /** 0-based index of the level the lobby opens on. */
  startLevelIndex: number;
  /** Hearts each player starts every level with (configuration `hearts`). */
  hearts: number;
  /** Time limit of every level until the host sets another; default 180 s (GDD §5.6). */
  timeLimitSeconds?: number;
}

/**
 * The host's settings: hearts and time limit, which each level is set up with (the configuration's at first, then the
 * host's Hearts and Time lists), and where the next respawn puts a character (the Respawn list, at once).
 */
export interface LevelSettings {
  hearts: number;
  timeLimitSeconds: number;
  respawn: RespawnChoice;
}

/** A participant in the room, seated or waiting without a role. */
export interface Presence {
  nickname: string;
  online: boolean;
}

export interface Game {
  readonly setup: GameSetup;
  /** Hearts and time limit the next level set up takes, and where the next respawn puts a character (`setRespawn`). */
  settings: LevelSettings;
  /** Hearts each player had when this level was set up. */
  maxHearts: number;
  /** Everyone in the room, seated or waiting, in arrival order (a `Map` keeps insertion order). */
  present: Map<string, Presence>;
  /** The participant holding each role; `null` while the seat is free (GDD §2). */
  seats: Record<Element, string | null>;
  /**
   * The last `seq` applied from each role's phone; 0 means none yet (the `seq` rule, `applyInput`). Forgotten when the
   * player joins, reconnects, drops or leaves, and on every level setup.
   */
  lastSeq: Record<Element, number>;
  phase: Phase;
  levelIndex: number;
  level: Level;
  /** 0 in the lobby, 1 on a level's first countdown, +1 on every restart. */
  attempt: number;
  /** Steps of the room session; advances in `countdown` and `playing` only and never goes back. */
  tick: number;
  /** Tick at which the running 3-2-1 ends; `null` outside `countdown`. */
  countdownEndTick: number | null;
  /** The host paused the level (Pause): it stays in `paused` until the host resumes it, even with everyone online. */
  pausedByHost: boolean;
  /** Steps played since "go" in this attempt: the clock and the level time. */
  playedSteps: number;
  timeLimitMs: number;
  world: World;
  hearts: Record<Element, number>;
  /** Each player's buttons: what they hold and the presses the next step consumes. */
  latches: Record<Element, InputLatch>;
  /** Set in `cleared`, `failed` and `finished`. */
  outcome: OutcomeWire | null;
  /** The latest clear of each level in this room session, by `levelIndex` ascending. */
  clears: ClearWire[];
}

/** The domain events of GDD §10, ready for `context.emit`. */
export type FirewaterEvent =
  | { type: typeof FIREWATER_EVENTS.levelStarted; payload: LevelStartedPayload }
  | { type: typeof FIREWATER_EVENTS.playerDied; payload: PlayerDiedPayload }
  | { type: typeof FIREWATER_EVENTS.gemCollected; payload: GemCollectedPayload }
  | { type: typeof FIREWATER_EVENTS.doorOpened; payload: DoorOpenedPayload }
  | { type: typeof FIREWATER_EVENTS.levelCleared; payload: LevelClearedPayload }
  | { type: typeof FIREWATER_EVENTS.levelFailed; payload: LevelFailedPayload };

/** Changes the screens see in the state only (no event on the wire): the server publishes them at once. */
export type GameNotice =
  | { type: 'phaseChanged'; phase: Phase }
  | { type: 'deviceChanged'; deviceIndex: number; active: boolean }
  | { type: 'respawned'; element: Element };

export type GameEvent = FirewaterEvent | GameNotice;

export function isFirewaterEvent(event: GameEvent): event is FirewaterEvent {
  return event.type.startsWith('firewater.');
}

/** A command either applies, with what it caused, or is refused (`COMMAND_NOT_ALLOWED`) with a reason. */
export type ActionResult = { ok: true; events: GameEvent[] } | { ok: false; reason: string };

const refuse = (reason: string): ActionResult => ({ ok: false, reason });

// ---------------------------------------------------------------------------------------------------------------
// Setup.

function levelAt(setup: GameSetup, levelIndex: number): Level {
  const level = setup.levels[levelIndex];
  if (!level) throw new RangeError(`no level ${String(levelIndex)}`);
  return level;
}

/** Nothing held, no press latched and no `seq` remembered for a role. */
function forgetInput(game: Game, element: Element): void {
  resetLatch(game.latches[element]);
  game.lastSeq[element] = 0;
}

/** Resets the level to its start: world at rest, full hearts, the clock full, nothing held. Keeps tick and clears. */
function resetLevel(game: Game, levelIndex: number): void {
  const level = levelAt(game.setup, levelIndex);
  game.levelIndex = levelIndex;
  game.level = level;
  game.playedSteps = 0;
  game.timeLimitMs = game.settings.timeLimitSeconds * 1000;
  game.world = createWorld(level);
  game.hearts = { fire: game.settings.hearts, water: game.settings.hearts };
  game.maxHearts = game.settings.hearts;
  for (const element of ELEMENTS) forgetInput(game, element);
  game.outcome = null;
  game.countdownEndTick = null;
  game.pausedByHost = false;
}

/** A game in the lobby of `setup.startLevelIndex`, with nobody in the room. */
export function createGame(setup: GameSetup): Game {
  const level = levelAt(setup, setup.startLevelIndex);
  const timeLimitSeconds = setup.timeLimitSeconds ?? DEFAULT_TIME_LIMIT_SECONDS;
  return {
    setup,
    settings: { hearts: setup.hearts, timeLimitSeconds, respawn: 'start' },
    maxHearts: setup.hearts,
    present: new Map(),
    seats: { fire: null, water: null },
    lastSeq: { fire: 0, water: 0 },
    phase: 'lobby',
    levelIndex: setup.startLevelIndex,
    level,
    attempt: 0,
    tick: 0,
    countdownEndTick: null,
    pausedByHost: false,
    playedSteps: 0,
    timeLimitMs: timeLimitSeconds * 1000,
    world: createWorld(level),
    hearts: { fire: setup.hearts, water: setup.hearts },
    latches: { fire: createLatch(), water: createLatch() },
    outcome: null,
    clears: [],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Seats.

/** The role a participant plays, or `null` without a seat. */
export function seatOf(game: Game, participantId: string): Element | null {
  return ELEMENTS.find((element) => game.seats[element] === participantId) ?? null;
}

/** The seated participant who is offline, if any (Fire first): the one a paused level waits for. */
function offlineSeat(game: Game): string | null {
  for (const element of ELEMENTS) {
    const participantId = game.seats[element];
    if (participantId !== null && game.present.get(participantId)?.online === false) {
      return participantId;
    }
  }
  return null;
}

function bothSeatedOnline(game: Game): boolean {
  return ELEMENTS.every((element) => {
    const participantId = game.seats[element];
    return participantId !== null && game.present.get(participantId)?.online === true;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Phases.

function setPhase(game: Game, phase: Phase, events: GameEvent[]): void {
  if (game.phase === phase) return;
  game.phase = phase;
  events.push({ type: 'phaseChanged', phase });
}

function beginCountdown(game: Game, events: GameEvent[]): void {
  game.countdownEndTick = game.tick + COUNTDOWN_STEPS;
  setPhase(game, 'countdown', events);
}

/** A level in its countdown or in play freezes: simulation and clock stop until everyone is back and the host resumes. */
function pause(game: Game, events: GameEvent[]): void {
  if (game.phase !== 'countdown' && game.phase !== 'playing') return;
  game.countdownEndTick = null;
  setPhase(game, 'paused', events);
}

/**
 * A level from its start (Start, Next or Restart level): reset, then its 3-2-1. While a seated player is offline it
 * waits for them in `paused`.
 */
function setUpLevel(game: Game, levelIndex: number, attempt: number): GameEvent[] {
  resetLevel(game, levelIndex);
  game.attempt = attempt;
  const events: GameEvent[] = [
    { type: FIREWATER_EVENTS.levelStarted, payload: { levelIndex, attempt } },
  ];
  beginCountdown(game, events);
  if (offlineSeat(game) !== null) pause(game, events);
  return events;
}

/** Back to the lobby of a level: the level at rest, attempt 0. */
function toLobby(game: Game, levelIndex: number): GameEvent[] {
  const events: GameEvent[] = [];
  resetLevel(game, levelIndex);
  game.attempt = 0;
  setPhase(game, 'lobby', events);
  return events;
}

/**
 * A seated player left (GDD §3): a level in its countdown, in play, paused or failed is abandoned for the lobby of the
 * same level; after a clear, the clear counts and the lobby opens on the next level; in the lobby or `finished` the
 * seat just frees.
 */
function abandonLevel(game: Game): GameEvent[] {
  switch (game.phase) {
    case 'lobby':
    case 'finished':
      return [];
    case 'cleared':
      return toLobby(game, game.levelIndex + 1);
    case 'countdown':
    case 'playing':
    case 'paused':
    case 'failed':
      return toLobby(game, game.levelIndex);
  }
}

/** The level is in its countdown or in play: the server runs the step loop only then. */
export function isRunning(game: Game): boolean {
  return game.phase === 'countdown' || game.phase === 'playing';
}

// ---------------------------------------------------------------------------------------------------------------
// Host actions (GDD §3).

/** Start level: from the lobby only, with both roles seated and online. */
export function startLevel(game: Game): ActionResult {
  if (game.phase !== 'lobby') return refuse('level start outside the lobby');
  if (!bothSeatedOnline(game)) return refuse('both roles must be seated and online');
  return { ok: true, events: setUpLevel(game, game.levelIndex, 1) };
}

/**
 * Play level (any level of the list, from any phase; no level waits for another to be cleared): with both roles
 * seated and online it starts from its countdown, like Start level; otherwise its lobby opens and waits for them.
 */
export function playLevel(game: Game, levelIndex: number): ActionResult {
  if (!Number.isInteger(levelIndex) || levelIndex < 0 || levelIndex >= game.setup.levels.length) {
    return refuse('no such level');
  }
  if (!bothSeatedOnline(game)) return { ok: true, events: toLobby(game, levelIndex) };
  const again = levelIndex === game.levelIndex && game.phase !== 'lobby';
  return { ok: true, events: setUpLevel(game, levelIndex, again ? game.attempt + 1 : 1) };
}

/**
 * Hearts (any phase): each player has `hearts` from the next level set up on (Start, Restart, Play level). A level
 * under way keeps its hearts; the level waiting in the lobby takes them at once.
 */
export function setHearts(game: Game, hearts: number): ActionResult {
  if (!Number.isInteger(hearts) || hearts < MIN_HEARTS || hearts > MAX_HEARTS) {
    return refuse('hearts out of range');
  }
  game.settings.hearts = hearts;
  if (game.phase === 'lobby') {
    game.hearts = { fire: hearts, water: hearts };
    game.maxHearts = hearts;
  }
  return { ok: true, events: [] };
}

/**
 * Time (any phase): the limit from the next level set up on, in whole seconds (GDD §5.6). A level under way keeps its clock; the level waiting in the lobby takes it at once.
 */
export function setTimeLimit(game: Game, seconds: number): ActionResult {
  if (
    !Number.isInteger(seconds) ||
    seconds < MIN_TIME_LIMIT_SECONDS ||
    seconds > MAX_TIME_LIMIT_SECONDS
  ) {
    return refuse('time limit out of range');
  }
  game.settings.timeLimitSeconds = seconds;
  if (game.phase === 'lobby') game.timeLimitMs = seconds * 1000;
  return { ok: true, events: [] };
}

/**
 * Respawn (any phase): where a character comes back after a death, from the next respawn on, a character already
 * waiting to respawn included (GDD §5.5): `start`, its spawn, or `safe-spot`, its ground trail a few tiles back from
 * where it fell.
 */
export function setRespawn(game: Game, choice: RespawnChoice): ActionResult {
  if (!(RESPAWN_CHOICES as readonly string[]).includes(choice)) return refuse('no such respawn');
  game.settings.respawn = choice;
  return { ok: true, events: [] };
}

/**
 * Pause: a level in its countdown, in play or already waiting for a player freezes until the host resumes it (Resume).
 * Refused in any other phase and when the host already paused it.
 */
export function pauseLevel(game: Game): ActionResult {
  if (game.phase !== 'countdown' && game.phase !== 'playing' && game.phase !== 'paused') {
    return refuse('pause outside countdown, playing and paused');
  }
  if (game.pausedByHost) return refuse('level already paused by the host');
  const events: GameEvent[] = [];
  game.pausedByHost = true;
  pause(game, events);
  return { ok: true, events };
}

/**
 * Resume: the level the host paused carries on with a 3-2-1 where it stopped; while a seated player is offline it keeps
 * waiting for them. Refused unless the host paused it.
 */
export function resumeLevel(game: Game): ActionResult {
  if (!game.pausedByHost) return refuse('level not paused by the host');
  const events: GameEvent[] = [];
  game.pausedByHost = false;
  if (offlineSeat(game) === null) beginCountdown(game, events);
  return { ok: true, events };
}

/** Restart level: from any phase but the lobby, with both roles seated; from `finished` it replays the last level. */
export function restartLevel(game: Game): ActionResult {
  if (game.phase === 'lobby') return refuse('no level to restart in the lobby');
  if (ELEMENTS.some((element) => game.seats[element] === null)) {
    return refuse('both roles must be seated');
  }
  return { ok: true, events: setUpLevel(game, game.levelIndex, game.attempt + 1) };
}

// ---------------------------------------------------------------------------------------------------------------
// Presence (GDD §2, §3): the platform's notices.

/**
 * A participant joined or reconnected. A known seat is kept and its `seq` forgotten (a new connection may be a
 * reloaded phone, whose sender counts from 1 again); a newcomer takes the first free role, Fire then Water, or waits
 * without one. Once every seated player is online, a paused level resumes with a 3-2-1 where it stopped, unless the host
 * paused it.
 */
export function connectParticipant(
  game: Game,
  participant: { participantId: string; nickname: string },
): GameEvent[] {
  const { participantId, nickname } = participant;
  game.present.set(participantId, { nickname, online: true });
  const role = seatOf(game, participantId);
  if (role !== null) {
    game.lastSeq[role] = 0;
  } else {
    const free = ELEMENTS.find((element) => game.seats[element] === null);
    if (free) {
      game.seats[free] = participantId;
      game.lastSeq[free] = 0;
    }
  }
  const events: GameEvent[] = [];
  if (game.phase === 'paused' && !game.pausedByHost && offlineSeat(game) === null) {
    beginCountdown(game, events);
  }
  return events;
}

/**
 * A participant's connection dropped; the seat is kept. A seated player's buttons are released (nothing stays pressed
 * while the phone is away) and their `seq` forgotten, and a level in its countdown or in play freezes.
 */
export function dropParticipant(game: Game, participantId: string): GameEvent[] {
  const who = game.present.get(participantId);
  if (!who) return [];
  who.online = false;
  const role = seatOf(game, participantId);
  const events: GameEvent[] = [];
  if (role !== null) {
    forgetInput(game, role);
    pause(game, events);
  }
  return events;
}

/**
 * A participant left the room, or stayed offline past the reconnection window. A seated player's level is abandoned
 * (`abandonLevel`) and their role goes at once to the first participant waiting without one, in arrival order.
 */
export function leaveParticipant(game: Game, participantId: string): GameEvent[] {
  game.present.delete(participantId);
  const role = seatOf(game, participantId);
  if (role === null) return [];
  game.seats[role] = null;
  forgetInput(game, role);
  const events = abandonLevel(game);
  const waiting = [...game.present.keys()].find((id) => seatOf(game, id) === null);
  if (waiting !== undefined) {
    game.seats[role] = waiting;
    game.lastSeq[role] = 0;
  }
  return events;
}

// ---------------------------------------------------------------------------------------------------------------
// Input (GDD §4).

/**
 * A phone's buttons (`firewater.input.set`), refused from a participant without a role and outside `INPUT_PHASES`
 * (input in `paused` applies on resume). The `seq` rule: the input applies when its `seq` is higher than the last one
 * applied for that role, or exactly 1, the first send of a fresh sender. The phone restarts at 1 on every mount, and a
 * remount on the same connection, or a reloaded phone whose new connection silently replaced the old one, brings a
 * seq 1 without any presence notice. Other late or repeated sends are ignored, not refused. Jump and Action presses
 * latch until the next played step.
 */
export function applyInput(
  game: Game,
  participantId: string,
  input: InputSetPayload,
): ActionResult {
  const role = seatOf(game, participantId);
  if (role === null) return refuse('participant without a role');
  if (!INPUT_PHASES.has(game.phase)) return refuse('input outside countdown, playing and paused');
  if (input.seq <= game.lastSeq[role] && input.seq !== 1) return { ok: true, events: [] };
  game.lastSeq[role] = input.seq;
  latchButtons(game.latches[role], input.buttons);
  return { ok: true, events: [] };
}

// ---------------------------------------------------------------------------------------------------------------
// The step.

function clockMsOf(game: Game): number {
  return Math.max(0, game.timeLimitMs - stepsToMs(game.playedSteps));
}

function levelTimeMs(game: Game): number {
  return Math.min(stepsToMs(game.playedSteps), game.timeLimitMs);
}

function fail(game: Game, reason: FailReason, events: GameEvent[]): void {
  const timeMs = levelTimeMs(game);
  game.outcome = { result: 'failed', reason, timeMs };
  events.push({
    type: FIREWATER_EVENTS.levelFailed,
    payload: { levelIndex: game.levelIndex, reason, timeMs },
  });
  setPhase(game, 'failed', events);
}

function clear(game: Game, events: GameEvent[]): void {
  const timeMs = levelTimeMs(game);
  game.outcome = { result: 'cleared', reason: null, timeMs };
  game.clears = [
    ...game.clears.filter((entry) => entry.levelIndex !== game.levelIndex),
    { levelIndex: game.levelIndex, timeMs },
  ].sort((a, b) => a.levelIndex - b.levelIndex);
  events.push({
    type: FIREWATER_EVENTS.levelCleared,
    payload: {
      levelIndex: game.levelIndex,
      timeMs,
      hearts: { fire: game.hearts.fire, water: game.hearts.water },
    },
  });
  const last = game.levelIndex >= game.setup.levels.length - 1;
  setPhase(game, last ? 'finished' : 'cleared', events);
}

/**
 * One 60 Hz step of the game; does nothing outside `countdown` and `playing`. In the countdown it only advances the
 * tick ("go" on its last step). In play: the physics step with the latched input (a dead character's is dropped),
 * then hearts for the deaths, the respawn countdowns, and the outcome: out of hearts, else the clear (both alive and
 * in their open doors), else the clock, so a clear on the last step counts.
 */
export function stepGame(game: Game): GameEvent[] {
  const events: GameEvent[] = [];
  if (game.phase === 'countdown') {
    game.tick += 1;
    if (game.countdownEndTick !== null && game.tick >= game.countdownEndTick) {
      game.countdownEndTick = null;
      setPhase(game, 'playing', events);
    }
    return events;
  }
  if (game.phase !== 'playing') return events;

  game.tick += 1;
  game.playedSteps += 1;
  const { level, world } = game;
  const deadBefore = ELEMENTS.filter((element) => !world.characters[element].alive);
  const read = (element: Element): StepInput => {
    const input = consumeLatch(game.latches[element]);
    return world.characters[element].alive ? input : noInput();
  };
  const inputs = { fire: read('fire'), water: read('water') };

  let outOfHearts = false;
  for (const event of stepWorld(level, world, inputs)) {
    switch (event.type) {
      case 'died': {
        const heartsLeft = Math.max(0, game.hearts[event.element] - 1);
        game.hearts[event.element] = heartsLeft;
        if (heartsLeft === 0) {
          // No respawn comes: the level fails at the end of this step.
          world.characters[event.element].respawnSteps = 0;
          outOfHearts = true;
        }
        events.push({
          type: FIREWATER_EVENTS.playerDied,
          payload: { element: event.element, cause: event.cause, heartsLeft },
        });
        break;
      }
      case 'gemCollected':
        events.push({
          type: FIREWATER_EVENTS.gemCollected,
          payload: {
            element: event.element,
            gemIndex: event.gemIndex,
            collected: event.collected,
            total: event.total,
          },
        });
        break;
      case 'doorOpened':
        events.push({ type: FIREWATER_EVENTS.doorOpened, payload: { element: event.element } });
        break;
      case 'deviceChanged':
        events.push(event);
        break;
    }
  }

  // Respawns: a character dead before this step counts down and reappears at its spawn, or at its last safe spot as the
  // host set it; nothing else changes.
  for (const element of deadBefore) {
    const character = world.characters[element];
    if (game.hearts[element] === 0 || character.respawnSteps <= 0) continue;
    character.respawnSteps -= 1;
    if (character.respawnSteps > 0) continue;
    respawn(level, world, element, game.settings.respawn);
    events.push({ type: 'respawned', element });
  }

  if (outOfHearts) fail(game, 'hearts', events);
  else if (ELEMENTS.every((element) => inOpenDoor(level, world, element))) clear(game, events);
  else if (clockMsOf(game) === 0) fail(game, 'time', events);
  return events;
}

// ---------------------------------------------------------------------------------------------------------------
// Wire state.

const clampWire = (value: number, max: number) => Math.min(Math.max(value, 0), max);

function characterWire(game: Game, element: Element): CharacterWire {
  const character = game.world.characters[element];
  return {
    x: clampWire(toWire(character.x), GRID_W * SUBTILE),
    y: clampWire(toWire(character.y), GRID_H * SUBTILE),
    facing: character.facing,
    alive: character.alive,
    respawnSteps: character.respawnSteps,
    hearts: game.hearts[element],
    gems: gemsCollected(game.level, game.world, element),
  };
}

function roleWire(game: Game, element: Element): RoleWire | null {
  const participantId = game.seats[element];
  const who = participantId === null ? undefined : game.present.get(participantId);
  return participantId === null || !who
    ? null
    : { participantId, nickname: who.nickname, online: who.online };
}

/** The public state (GDD §10) of the game. */
export function publicStateOf(game: Game): FirewaterPublicState {
  const { world } = game;
  return {
    phase: game.phase,
    levelIndex: game.levelIndex,
    levelNumber: game.levelIndex + 1,
    maxHearts: game.maxHearts,
    heartsChoice: String(game.settings.hearts) as FirewaterPublicState['heartsChoice'],
    timeChoice: String(game.settings.timeLimitSeconds),
    respawnChoice: game.settings.respawn,
    attempt: game.attempt,
    tick: game.tick,
    countdownEndTick: game.countdownEndTick,
    clockMs: clockMsOf(game),
    timeLimitMs: game.timeLimitMs,
    roles: { fire: roleWire(game, 'fire'), water: roleWire(game, 'water') },
    characters: { fire: characterWire(game, 'fire'), water: characterWire(game, 'water') },
    devices: [...world.devices],
    movers: world.movers.map((mover) => [
      clampWire(toWire(mover.x), GRID_W * SUBTILE),
      clampWire(toWire(mover.y), GRID_H * SUBTILE),
    ]),
    gems: [...world.gems],
    doorsOpen: { fire: world.doorsOpen.fire, water: world.doorsOpen.water },
    waitingFor: game.phase === 'paused' ? offlineSeat(game) : null,
    pausedByHost: game.pausedByHost,
    outcome: game.outcome === null ? null : { ...game.outcome },
    clears: game.clears.map((entry) => ({ ...entry })),
  };
}
