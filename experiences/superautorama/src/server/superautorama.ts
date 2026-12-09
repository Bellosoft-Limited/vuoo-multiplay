// Super Autorama server module (GDD §5, §10, §11): all authority lives here. Phones send only a throttle level; the
// rules in `rules/` simulate every car at a fixed 60 Hz and the state goes out at 20 Hz. The loop runs only while a
// countdown, race, results or cup podium screen is up; the lobby is idle. State lives only in the instance (ADR-0007).
import {
  ExperienceError,
  type Experience,
  type ExperienceCommand,
  type ExperienceContext,
  type ParticipantInfo,
} from '@vuoo/experience-sdk';

import {
  SUPERAUTORAMA_COMMANDS,
  type RacePhase,
  type SuperautoramaConfiguration,
  type ThrottleSetPayload,
} from '../contracts.js';
import { STEP_DT } from '../rules/physics.js';
import {
  abortRace,
  connectParticipant,
  createCupRace,
  createRace,
  disconnectParticipant,
  endCup,
  presentParticipants,
  privateStateOf,
  publicStateOf,
  removeParticipant,
  setThrottle,
  startRace,
  stepRace,
  usePowerUp,
  type Race,
  type RaceEvent,
  type RaceRefusal,
} from '../rules/race.js';
import { buildTrack } from '../rules/track.js';
import { resolveRoomTracks } from '../rules/tracks/index.js';

/** Repeats `run` every `ms` milliseconds until the returned function is called. */
export interface Scheduler {
  every(ms: number, run: () => void): () => void;
}

export interface SuperautoramaOptions {
  /** Loop timer; tests pass a manual one. Default: `setInterval`. */
  scheduler?: Scheduler;
  /** Monotonic clock in milliseconds; tests pass a fake. Default: `performance.now`. */
  now?: () => number;
  /** Seed of the power-up draw for each room; tests pass a fixed one. Default: a random 32-bit integer. */
  seed?: () => number;
}

const defaultScheduler: Scheduler = {
  every(ms, run) {
    const handle = setInterval(run, ms);
    return () => {
      clearInterval(handle);
    };
  },
};

const STEP_MS = STEP_DT * 1000;
/** Steps per state publication: 60 Hz simulation, 20 Hz state. */
const PUBLISH_EVERY = 3;
/** After a stall the loop catches up by at most this many steps; the rest of the lag is dropped. */
const MAX_CATCH_UP = 5;

/** Participant that left the room while the experience was publishing: nobody to send to. */
function isUnknownParticipant(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'UNKNOWN_PARTICIPANT';
}

/** Read through a function: `stepRace` changes the phase, which control-flow analysis cannot see. */
const phaseOf = (race: Race): RacePhase => race.phase;

function refusal(outcome: object): outcome is RaceRefusal {
  return 'refused' in outcome;
}

export function createSuperautorama(
  options: SuperautoramaOptions = {},
): Experience<SuperautoramaConfiguration> {
  const scheduler = options.scheduler ?? defaultScheduler;
  // `performance.now` never steps back with the wall clock (NTP); a clock that does anyway only pauses the loop.
  const now = options.now ?? (() => performance.now());
  const seed = options.seed ?? (() => Math.floor(Math.random() * 2 ** 32));

  let context: ExperienceContext<SuperautoramaConfiguration> | undefined;
  let race: Race | undefined;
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

  function current(): ExperienceContext<SuperautoramaConfiguration> {
    if (!context)
      throw new ExperienceError('EXPERIENCE_NOT_READY', 'Super Autorama has no context');
    return context;
  }

  function currentRace(): Race {
    if (!race) throw new ExperienceError('EXPERIENCE_NOT_READY', 'Super Autorama has no race');
    return race;
  }

  async function emitAll(events: readonly RaceEvent[]): Promise<void> {
    for (const event of events) await current().emit(event);
  }

  /** Public state to every screen, then each phone whose own view changed. */
  async function publish(): Promise<void> {
    const target = currentRace();
    await current().updateState(publicStateOf(target));
    for (const participantId of presentParticipants(target)) {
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
    const target = race;
    if (!target || target.phase === 'lobby') {
      halt();
      return;
    }
    const time = now();
    behindMs += Math.max(0, time - lastNow);
    lastNow = time;
    const events: RaceEvent[] = [];
    let publishNow = false;
    let steps = 0;
    while (behindMs >= STEP_MS - 1e-6 && steps < MAX_CATCH_UP && phaseOf(target) !== 'lobby') {
      const phase = phaseOf(target);
      events.push(...stepRace(target));
      sincePublish += 1;
      // Phase changes (go, results, back to the lobby) go out at once; the rest at 20 Hz.
      if (phaseOf(target) !== phase || sincePublish >= PUBLISH_EVERY) publishNow = true;
      behindMs -= STEP_MS;
      steps += 1;
    }
    if (steps === MAX_CATCH_UP) behindMs = 0;
    if (phaseOf(target) === 'lobby') halt();
    if (publishNow) sincePublish = 0;
    if (!publishNow && events.length === 0) return;
    send(async () => {
      await emitAll(events);
      if (publishNow) await publish();
    }).catch(() => {
      // Nothing can surface an error from here; stop the loop instead of failing on every tick.
      halt();
    });
  }

  function startLoop(): void {
    halt();
    lastNow = now();
    behindMs = 0;
    sincePublish = 0;
    stopLoop = scheduler.every(STEP_MS, tick);
  }

  function participantOf(command: ExperienceCommand): string {
    if (command.actor.role !== 'participant') {
      throw new ExperienceError('INVALID_COMMAND', `${command.type} without participant`);
    }
    return command.actor.participantId;
  }

  function throttle(participantId: string, payload: ThrottleSetPayload): Promise<void> {
    // Payload already validated by the Runtime with `throttleSetPayloadSchema`; an older seq is dropped silently.
    const outcome = setThrottle(currentRace(), participantId, payload.level, payload.seq);
    if (outcome !== 'applied' && outcome !== 'ignored') {
      return Promise.reject(new ExperienceError('COMMAND_NOT_ALLOWED', outcome.refused));
    }
    return Promise.resolve();
  }

  async function powerUp(participantId: string): Promise<void> {
    const outcome = usePowerUp(currentRace(), participantId);
    if (refusal(outcome)) throw new ExperienceError('COMMAND_NOT_ALLOWED', outcome.refused);
    // Out at once, not at the next 20 Hz publication: the phone's button and the big screen react together.
    await send(async () => {
      await current().emit(outcome);
      await publish();
    });
  }

  async function start(): Promise<void> {
    // A host action is always offered in the room settings; the race decides whether it applies now.
    const outcome = startRace(currentRace());
    if (refusal(outcome)) throw new ExperienceError('COMMAND_NOT_ALLOWED', outcome.refused);
    startLoop();
    await send(async () => {
      await current().emit(outcome);
      await publish();
    });
  }

  async function abort(): Promise<void> {
    const outcome = abortRace(currentRace());
    if (refusal(outcome)) throw new ExperienceError('COMMAND_NOT_ALLOWED', outcome.refused);
    halt();
    await send(async () => {
      await current().emit(outcome);
      await publish();
    });
  }

  async function finishCup(): Promise<void> {
    const outcome = endCup(currentRace());
    if (refusal(outcome)) throw new ExperienceError('COMMAND_NOT_ALLOWED', outcome.refused);
    // The podium counts down, so the loop runs (it may have been idle in the lobby).
    startLoop();
    await send(async () => {
      await emitAll(outcome);
      await publish();
    });
  }

  async function connect(participant: ParticipantInfo): Promise<void> {
    connectParticipant(currentRace(), participant);
    if (started) await send(publish);
  }

  return {
    initialize(received) {
      context = received;
      const { configuration } = received;
      const settings = {
        lanes: configuration.lanes,
        laps: configuration.laps,
        difficulty: configuration.difficulty,
        deslotPenaltyMs: configuration.deslotPenaltyMs,
        finish: configuration.finish,
        graceMs: configuration.graceMs,
        throttleMode: configuration.throttleMode,
        powerUps: configuration.powerUps,
        mode: configuration.mode,
      };
      const tracks = resolveRoomTracks(configuration).map((track) =>
        buildTrack(track.spec, configuration.lanes),
      );
      const [track] = tracks;
      if (!track) throw new ExperienceError('EXPERIENCE_NOT_READY', 'Super Autorama has no track');
      race =
        configuration.trackPreset === 'cup'
          ? createCupRace(settings, tracks, seed())
          : createRace(settings, track, seed());
      for (const participant of received.participants) connectParticipant(race, participant);
      return Promise.resolve();
    },

    async start() {
      started = true;
      await send(publish);
    },

    handleCommand(command) {
      switch (command.type) {
        case SUPERAUTORAMA_COMMANDS.throttleSet:
          return throttle(participantOf(command), command.payload as ThrottleSetPayload);
        case SUPERAUTORAMA_COMMANDS.powerUpUse:
          return powerUp(participantOf(command));
        case SUPERAUTORAMA_COMMANDS.raceStart:
          return start();
        case SUPERAUTORAMA_COMMANDS.raceAbort:
          return abort();
        case SUPERAUTORAMA_COMMANDS.cupEnd:
          return finishCup();
        default:
          throw new ExperienceError('INVALID_COMMAND', command.type);
      }
    },

    participantJoined: connect,
    participantReconnected: connect,
    async participantDisconnected(participantId) {
      disconnectParticipant(currentRace(), participantId);
      if (started) await send(publish);
    },
    async participantLeft(participantId) {
      removeParticipant(currentRace(), participantId);
      sentPrivate.delete(participantId);
      if (started) await send(publish);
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
      race = undefined;
      context = undefined;
      return Promise.resolve();
    },
  };
}
