// Bandeja Cooperativa server module (GDD §5, §10, §11): the adapter between the Runtime and the pure rules. It owns
// the clock and the loop (a fixed 60 Hz step with bounded catch-up, state published at 30 Hz and at once on phase
// changes and events), turns commands into rule calls and publishes only through the SDK context.
import {
  ExperienceError,
  type Experience,
  type ExperienceCommand,
  type ExperienceContext,
  type ParticipantInfo,
} from '@vuoo/experience-sdk';

import {
  BANDEJA_COMMANDS,
  TICKS_PER_SECOND,
  type BandejaConfiguration,
  type EndSetPayload,
  type MatchPhase,
  type ReadySetPayload,
} from '../contracts.js';
import {
  changeStage,
  connectParticipant,
  createMatch,
  disconnectParticipant,
  endMatch,
  isRefusal,
  removeParticipant,
  setLevel,
  setReady,
  SIDES,
  startMatch,
  stepMatch,
  type Match,
  type MatchEvent,
  type MatchRefusal,
} from '../rules/match.js';
import { stagesOf } from '../rules/panels/index.js';
import { privateStateOf, publicStateOf, toExperienceEvent } from '../rules/state.js';

export interface Scheduler {
  every(ms: number, run: () => void): () => void;
}

export interface BandejaOptions {
  /** Loop timer; tests pass a manual one. Default: `setInterval`. */
  scheduler?: Scheduler;
  /** Monotonic clock in milliseconds; tests pass a fake. Default: `performance.now`. */
  now?: () => number;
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
/** Steps per state publication: 60 Hz simulation, 30 Hz state. */
const PUBLISH_EVERY = 2;
/** After a stall the loop catches up by at most this many steps; the rest of the lag is dropped. */
const MAX_CATCH_UP = 5;

/** Participant that left the room while the experience was publishing: nobody to send to. */
function isUnknownParticipant(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'UNKNOWN_PARTICIPANT';
}

/** Read through a function: `stepMatch` changes the phase, which control-flow analysis cannot see. */
const phaseOf = (match: Match): MatchPhase => match.phase;

function refused(outcome: MatchRefusal): ExperienceError {
  return new ExperienceError('COMMAND_NOT_ALLOWED', outcome.refused);
}

export function createBandeja(options: BandejaOptions = {}): Experience<BandejaConfiguration> {
  const scheduler = options.scheduler ?? defaultScheduler;
  // `performance.now` never steps back with the wall clock (NTP); a clock that does anyway only pauses the loop.
  const now = options.now ?? (() => performance.now());

  let context: ExperienceContext<BandejaConfiguration> | undefined;
  let match: Match | undefined;
  let started = false;
  let stopLoop: (() => void) | undefined;
  let lastNow = 0;
  let behindMs = 0;
  let sincePublish = 0;
  /** Last private state sent to each phone, as JSON: only changes are sent again. */
  const sentPrivate = new Map<string, string>();
  /**
   * Every publication goes through this queue, in order, so a loop publication never lands after the newer state of
   * a command (the last state published is the one the Runtime keeps for snapshots).
   */
  let outbox: Promise<unknown> = Promise.resolve();

  function send(work: () => Promise<void>): Promise<void> {
    const next = outbox.then(work);
    outbox = next.catch(() => undefined);
    return next;
  }

  function current(): ExperienceContext<BandejaConfiguration> {
    if (!context) throw new ExperienceError('EXPERIENCE_NOT_READY', 'Bandeja has no context');
    return context;
  }

  function currentMatch(): Match {
    if (!match) throw new ExperienceError('EXPERIENCE_NOT_READY', 'Bandeja has no match');
    return match;
  }

  async function emitAll(events: readonly MatchEvent[]): Promise<void> {
    for (const event of events) await current().emit(toExperienceEvent(event));
  }

  /** Public state to every screen, then each seated phone whose own view changed. */
  async function publish(): Promise<void> {
    const target = currentMatch();
    await current().updateState(publicStateOf(target));
    for (const side of SIDES) {
      const participantId = target.seats[side]?.participantId;
      if (!participantId) continue;
      const state = privateStateOf(target, participantId);
      const json = JSON.stringify(state);
      if (sentPrivate.get(participantId) === json) continue;
      try {
        await current().updateParticipantState(participantId, state);
        sentPrivate.set(participantId, json);
      } catch (error) {
        if (!isUnknownParticipant(error)) throw error;
      }
    }
  }

  function halt(): void {
    stopLoop?.();
    stopLoop = undefined;
  }

  /** The interval callback: a failure stops the loop instead of escaping the timer as an uncaught exception. */
  function tick(): void {
    try {
      advance();
    } catch {
      halt();
    }
  }

  function advance(): void {
    const target = match;
    if (!target || target.phase === 'lobby') {
      halt();
      return;
    }
    const time = now();
    behindMs += Math.max(0, time - lastNow);
    lastNow = time;
    const events: MatchEvent[] = [];
    let publishNow = false;
    let steps = 0;
    while (behindMs >= STEP_MS - 1e-6 && steps < MAX_CATCH_UP && phaseOf(target) !== 'lobby') {
      const phase = phaseOf(target);
      events.push(...stepMatch(target));
      sincePublish += 1;
      // Phase changes (go, results, back to the lobby) and events go out at once; the rest at 30 Hz.
      if (phaseOf(target) !== phase || sincePublish >= PUBLISH_EVERY) publishNow = true;
      behindMs -= STEP_MS;
      steps += 1;
    }
    if (steps === MAX_CATCH_UP) behindMs = 0;
    if (phaseOf(target) === 'lobby') halt();
    if (events.length > 0) publishNow = true;
    if (!publishNow) return;
    sincePublish = 0;
    send(async () => {
      await emitAll(events);
      await publish();
    }).catch(() => {
      // Nothing can surface an error from here; stop the loop instead of failing on every tick.
      halt();
    });
  }

  /** Runs the loop exactly while the match is outside the lobby. */
  function syncLoop(): void {
    if (!match || match.phase === 'lobby') {
      halt();
      return;
    }
    if (stopLoop) return;
    lastNow = now();
    behindMs = 0;
    sincePublish = 0;
    stopLoop = scheduler.every(STEP_MS, tick);
  }

  /** Applies the outcome of a command: refuse, or start the loop if needed and publish its events at once. */
  async function apply(outcome: MatchEvent[] | MatchRefusal): Promise<void> {
    if (isRefusal(outcome)) throw refused(outcome);
    syncLoop();
    await send(async () => {
      await emitAll(outcome);
      await publish();
    });
  }

  function participantOf(command: ExperienceCommand): string {
    if (command.actor.role !== 'participant') {
      throw new ExperienceError('INVALID_COMMAND', `${command.type} without participant`);
    }
    return command.actor.participantId;
  }

  function level(participantId: string, payload: EndSetPayload): Promise<void> {
    // Payload already validated by the Runtime; the new height goes out with the next 30 Hz publication.
    const outcome = setLevel(currentMatch(), participantId, payload.level, payload.seq);
    return outcome ? Promise.reject(refused(outcome)) : Promise.resolve();
  }

  /** Presence changes publish at once; a drop or an exit may also end a countdown or a match. */
  async function presence(events: MatchEvent[]): Promise<void> {
    if (!started) return;
    syncLoop();
    await send(async () => {
      await emitAll(events);
      await publish();
    });
  }

  async function connect(participant: ParticipantInfo): Promise<void> {
    await presence(connectParticipant(currentMatch(), participant));
  }

  return {
    initialize(received) {
      context = received;
      const { configuration } = received;
      match = createMatch({
        ...stagesOf(configuration),
        durationSec: configuration.durationSec,
        speed: configuration.speed,
        openSides: configuration.openSides,
      });
      for (const participant of received.participants) connectParticipant(match, participant);
      return Promise.resolve();
    },

    // Runs when the room opens, possibly with nobody in it (ADR-0008).
    async start() {
      started = true;
      await send(publish);
    },

    async handleCommand(command) {
      if (!started) throw new ExperienceError('EXPERIENCE_NOT_READY');
      // The Runtime already checked the type, the actor and the payload schema; here only the game rules.
      switch (command.type) {
        case BANDEJA_COMMANDS.endSet:
          return level(participantOf(command), command.payload as EndSetPayload);
        case BANDEJA_COMMANDS.readySet:
          return apply(
            setReady(
              currentMatch(),
              participantOf(command),
              (command.payload as ReadySetPayload).ready,
            ),
          );
        case BANDEJA_COMMANDS.matchStart:
          return apply(startMatch(currentMatch()));
        case BANDEJA_COMMANDS.matchEnd:
          return apply(endMatch(currentMatch()));
        case BANDEJA_COMMANDS.panelPrevious:
          return apply(changeStage(currentMatch(), -1));
        case BANDEJA_COMMANDS.panelNext:
          return apply(changeStage(currentMatch(), 1));
        default:
          throw new ExperienceError('INVALID_COMMAND', `unknown command ${command.type}`);
      }
    },

    participantJoined: connect,
    participantReconnected: connect,
    async participantDisconnected(participantId) {
      await presence(disconnectParticipant(currentMatch(), participantId));
    },
    async participantLeft(participantId) {
      const events = removeParticipant(currentMatch(), participantId);
      sentPrivate.delete(participantId);
      await presence(events);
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
      match = undefined;
      context = undefined;
      return Promise.resolve();
    },
  };
}
