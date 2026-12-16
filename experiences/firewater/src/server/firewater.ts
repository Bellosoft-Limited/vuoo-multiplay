// Fire x Water server module (GDD §3, §10, §11): a thin adapter over the game in `rules/game.ts`, which holds every rule
// (seats, presence, input acceptance, phases, the simulation, the clock and the outcome). Phones send only their
// button state. This adapter hands the game the platform's presence notices and the commands, turns its refusals into
// `COMMAND_NOT_ALLOWED`, runs the step loop and publishes through the SDK context. State lives only in the instance
// (ADR-0007).
//
// The loop follows Stackles and Super Autorama: an injected `Scheduler` and clock, a fixed 60 Hz step with an
// accumulator and bounded catch-up, the full public state every third step and at once on any game event, and timers
// cleared whenever the level stops running and in `stop()` and `dispose()`. A throw in the loop, or a loop publication
// that fails, stops the timer and marks the instance faulted: the next command or presence notice fails with a plain
// error, so the Runtime stops the experience and logs it (GDD §10).
import {
  ExperienceError,
  type Experience,
  type ExperienceCommand,
  type ExperienceContext,
} from '@vuoo/experience-sdk';

import {
  DEFAULT_HEARTS,
  FIREWATER_COMMANDS,
  START_LEVELS,
  TICKS_PER_SECOND,
  type FirewaterConfiguration,
  type HeartsSetPayload,
  type InputSetPayload,
  type LevelPlayPayload,
  type RespawnSetPayload,
  type TimeSetPayload,
} from '../contracts.js';
import {
  applyInput,
  connectParticipant,
  createGame,
  dropParticipant,
  isFirewaterEvent,
  isRunning,
  leaveParticipant,
  pauseLevel,
  playLevel,
  publicStateOf,
  restartLevel,
  resumeLevel,
  seatOf,
  setHearts,
  setRespawn,
  setTimeLimit,
  startLevel,
  stepGame,
  type ActionResult,
  type Game,
  type GameEvent,
} from '../rules/game.js';
import type { Level } from '../rules/level.js';
import { levelSetOf } from '../rules/levels/index.js';
import { privateStateOf } from '../rules/state.js';

/** Repeats `run` every `ms` milliseconds until the returned function is called. */
export interface Scheduler {
  every(ms: number, run: () => void): () => void;
}

export interface FirewaterOptions {
  /** Loop timer; tests pass a manual one. Default: `setInterval`. */
  scheduler?: Scheduler;
  /** Monotonic clock in milliseconds; tests pass a fake. Default: `performance.now`. */
  now?: () => number;
  /** The levels in play order; tests pass their own. Default: the room's level set (`levelSetOf`, GDD §9). */
  levels?: readonly Level[];
}

const defaultScheduler: Scheduler = {
  every(ms, run) {
    const handle = setInterval(run, ms);
    return () => {
      clearInterval(handle);
    };
  },
};

const STEP_MS = 1000 / TICKS_PER_SECOND;
/** Steps per state publication: 60 Hz simulation, 20 Hz state. */
const PUBLISH_EVERY = 3;
/** After a stall the loop catches up by at most this many steps; the rest of the lag is dropped. */
const MAX_CATCH_UP = 5;

/** Participant that left the room while the experience was publishing: nobody to send to. */
function isUnknownParticipant(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'UNKNOWN_PARTICIPANT';
}

export function createFirewater(
  options: FirewaterOptions = {},
): Experience<FirewaterConfiguration> {
  const scheduler = options.scheduler ?? defaultScheduler;
  // `performance.now` never steps back with the wall clock (NTP).
  const now = options.now ?? (() => performance.now());

  let context: ExperienceContext<FirewaterConfiguration> | undefined;
  let game: Game | undefined;
  let started = false;
  /** The step loop threw or failed to publish: the next command or presence notice fails (GDD §10). */
  let faulted = false;
  let stopLoop: (() => void) | undefined;
  let lastNow = 0;
  let behindMs = 0;
  let sincePublish = 0;
  /** Last private state sent to each phone, as JSON: only changes are sent again. */
  const sentPrivate = new Map<string, string>();
  /** Publications run in order, so a loop publication never lands after the newer state of a command. */
  let outbox: Promise<unknown> = Promise.resolve();

  function current(): ExperienceContext<FirewaterConfiguration> {
    if (!context) throw new ExperienceError('EXPERIENCE_NOT_READY', 'Fire x Water has no context');
    return context;
  }

  function currentGame(): Game {
    if (!game) throw new ExperienceError('EXPERIENCE_NOT_READY', 'Fire x Water has no game');
    return game;
  }

  /** A plain error, not an `ExperienceError`: the Runtime stops the instance and logs it. */
  function assertHealthy(): void {
    if (faulted) throw new Error('Fire x Water stopped: its step loop failed');
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Publishing.

  function send(work: () => Promise<void>): Promise<void> {
    const next = outbox.then(work);
    outbox = next.catch(() => undefined);
    return next;
  }

  /** Public state to every screen, then each phone whose own view changed. */
  async function publish(): Promise<void> {
    if (!started || !game) return;
    const target = game;
    const state = publicStateOf(target);
    await current().updateState(state);
    for (const participantId of target.present.keys()) {
      const privateState = privateStateOf(state, target.level, seatOf(target, participantId));
      const json = JSON.stringify(privateState);
      if (sentPrivate.get(participantId) === json) continue;
      try {
        await current().updateParticipantState(participantId, privateState);
        sentPrivate.set(participantId, json);
      } catch (error) {
        if (!isUnknownParticipant(error)) throw error;
      }
    }
  }

  /** The game's events for the screens, then the state: what a command or a presence change caused. */
  function announce(events: readonly GameEvent[]): Promise<void> {
    if (!started) return Promise.resolve();
    const wire = events.filter(isFirewaterEvent);
    return send(async () => {
      for (const event of wire) await current().emit(event);
      await publish();
    });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Loop: runs only while the level is in its countdown or in play.

  function halt(): void {
    stopLoop?.();
    stopLoop = undefined;
  }

  /** Nothing can surface an error from the timer: stop the loop and fail the next call instead. */
  function fault(): void {
    halt();
    if (started) faulted = true;
  }

  /** Starts the loop when the level runs and stops it otherwise. */
  function syncLoop(): void {
    if (!started || faulted || !game || !isRunning(game)) {
      halt();
      return;
    }
    if (stopLoop) return;
    lastNow = now();
    behindMs = 0;
    sincePublish = 0;
    stopLoop = scheduler.every(STEP_MS, tick);
  }

  /** The interval callback: a failure must not escape the timer as an uncaught exception. */
  function tick(): void {
    try {
      advance();
    } catch {
      fault();
    }
  }

  function advance(): void {
    const target = game;
    if (!started || !target || !isRunning(target)) {
      halt();
      return;
    }
    const time = now();
    behindMs += Math.max(0, time - lastNow);
    lastNow = time;
    const events: GameEvent[] = [];
    let steps = 0;
    while (behindMs >= STEP_MS - 1e-6 && steps < MAX_CATCH_UP && isRunning(target)) {
      events.push(...stepGame(target));
      sincePublish += 1;
      behindMs -= STEP_MS;
      steps += 1;
    }
    if (steps === MAX_CATCH_UP) behindMs = 0;
    if (!isRunning(target)) halt();
    // Deaths, toggles, gem pickups, door openings, respawns and phase changes go out at once; the rest at 20 Hz.
    if (events.length === 0 && sincePublish < PUBLISH_EVERY) return;
    sincePublish = 0;
    announce(events).catch(fault);
  }

  /**
   * A command's outcome: refused, or the loop and the screens follow. A host action always publishes the state, since
   * it can change it without an event (Play level from one lobby to another); an input waits for the loop.
   */
  async function apply(result: ActionResult, from: 'host' | 'input' = 'host'): Promise<void> {
    if (!result.ok) throw new ExperienceError('COMMAND_NOT_ALLOWED', result.reason);
    syncLoop();
    if (from === 'host' || result.events.length > 0) await announce(result.events);
  }

  /** A presence notice: the game decides, then the loop and the screens follow (the seats may have changed). */
  async function presence(change: (target: Game) => GameEvent[]): Promise<void> {
    assertHealthy();
    const target = game;
    if (!target) return;
    const events = change(target);
    syncLoop();
    await announce(events);
  }

  function participantOf(command: ExperienceCommand): string {
    if (command.actor.role !== 'participant') {
      throw new ExperienceError('INVALID_COMMAND', `${command.type} without participant`);
    }
    return command.actor.participantId;
  }

  return {
    initialize(received) {
      context = received;
      const { configuration } = received;
      game = createGame({
        levels: options.levels ?? levelSetOf(configuration),
        // The room opens on the first level, with the default hearts and time limit; the host changes them
        // in Game controls (GDD §3).
        startLevelIndex: 0,
        hearts: DEFAULT_HEARTS,
      });
      for (const participant of received.participants) connectParticipant(game, participant);
      return Promise.resolve();
    },

    // Runs when the room opens, possibly with nobody in it (ADR-0008).
    async start() {
      started = true;
      syncLoop();
      await send(publish);
    },

    async handleCommand(command) {
      assertHealthy();
      if (!started) throw new ExperienceError('EXPERIENCE_NOT_READY');
      // The Runtime already checked the type, the actor and the payload schema; the game decides the rest.
      switch (command.type) {
        case FIREWATER_COMMANDS.inputSet: {
          const payload = command.payload as InputSetPayload;
          return apply(applyInput(currentGame(), participantOf(command), payload), 'input');
        }
        case FIREWATER_COMMANDS.levelStart:
          return apply(startLevel(currentGame()));
        case FIREWATER_COMMANDS.levelPause:
          return apply(pauseLevel(currentGame()));
        case FIREWATER_COMMANDS.levelResume:
          return apply(resumeLevel(currentGame()));
        case FIREWATER_COMMANDS.levelRestart:
          return apply(restartLevel(currentGame()));
        case FIREWATER_COMMANDS.levelPlay: {
          const { choice } = command.payload as LevelPlayPayload;
          return apply(playLevel(currentGame(), START_LEVELS.indexOf(choice)));
        }
        case FIREWATER_COMMANDS.heartsSet: {
          const { choice } = command.payload as HeartsSetPayload;
          return apply(setHearts(currentGame(), Number(choice)));
        }
        case FIREWATER_COMMANDS.timeSet: {
          const { choice } = command.payload as TimeSetPayload;
          return apply(setTimeLimit(currentGame(), Number(choice)));
        }
        case FIREWATER_COMMANDS.respawnSet: {
          const { choice } = command.payload as RespawnSetPayload;
          return apply(setRespawn(currentGame(), choice));
        }
        default:
          throw new ExperienceError('INVALID_COMMAND', `unknown command ${command.type}`);
      }
    },

    participantJoined: (participant) =>
      presence((target) => connectParticipant(target, participant)),
    participantReconnected: (participant) =>
      presence((target) => connectParticipant(target, participant)),
    participantDisconnected: (participantId) =>
      presence((target) => dropParticipant(target, participantId)),
    participantLeft: (participantId) => {
      sentPrivate.delete(participantId);
      return presence((target) => leaveParticipant(target, participantId));
    },

    stop() {
      halt();
      started = false;
      return Promise.resolve();
    },

    dispose() {
      halt();
      started = false;
      sentPrivate.clear();
      game = undefined;
      context = undefined;
      return Promise.resolve();
    },
  };
}
