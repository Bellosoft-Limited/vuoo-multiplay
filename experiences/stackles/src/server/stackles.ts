// Stackles server module: all authority lives here. Controllers send only button intentions; the server
// runs the deterministic physics in `rules/` at a fixed 60 Hz and publishes lean state at 20 Hz.
// State lives only in the instance (ADR-0007); the loop is created at level start and cleared on stop,
// reset, completion and dispose.
import {
  ExperienceError,
  type Experience,
  type ExperienceCommand,
  type ExperienceContext,
  type ParticipantInfo,
} from '@vuoo/experience-sdk';

import {
  STACKLES_COMMANDS,
  STACKLES_EVENTS,
  WIRE_SCALE,
  type InputSetPayload,
  type MomentPayload,
  type StacklesConfiguration,
  type StacklesPrivateState,
  type StacklesPublicState,
} from '../contracts.js';
import { LEVELS } from '../rules/levels.js';
import { STEP_DT } from '../rules/level.js';
import {
  addPlayer,
  createWorld,
  removePlayer,
  setGhost,
  step,
  type World,
  type WorldEvent,
} from '../rules/physics.js';

/** Repeats `run` every `ms` milliseconds until the returned function is called. */
export interface Scheduler {
  every(ms: number, run: () => void): () => void;
}

export interface StacklesOptions {
  /** Loop timer; tests pass a manual one. Default: `setInterval`. */
  scheduler?: Scheduler;
  /** Monotonic clock in milliseconds; tests pass a fake. Default: `Date.now`. */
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

const STEP_MS = STEP_DT * 1000;
/** Steps per state publication: 60 Hz simulation, 20 Hz state. */
const PUBLISH_EVERY = 3;
/** After a stall the loop catches up by at most this many steps; the rest of the lag is dropped. */
const MAX_CATCH_UP = 5;
/** A player with no input for this long becomes a ghost so the level is never blocked (45 s). */
const IDLE_STEPS = 45 * 60;

interface Player {
  /** Player number 1-8 (colour, accessory, badge); 0 while waiting in the queue. */
  n: number;
  online: boolean;
  buttons: number;
  /** Highest input sequence accepted; older packets are ignored. */
  seq: number;
  /** World tick of the last input command (idle detection). */
  lastInputTick: number;
}

/** Participant that left the room while the experience was publishing: nobody to send to. */
function isUnknownParticipant(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'UNKNOWN_PARTICIPANT';
}

function toMoment(event: WorldEvent, numberOf: (bodyId: number) => number): MomentPayload | null {
  switch (event.type) {
    case 'fell':
    case 'starTaken':
    case 'entered': {
      const n = numberOf(event.id);
      return n > 0 ? { kind: event.type, n } : null;
    }
    case 'checkpoint':
      return { kind: 'checkpoint', index: event.index };
    case 'starDropped':
    case 'gateOpened':
    case 'levelComplete':
    case 'levelRestarted':
      return { kind: event.type };
  }
}

export function createStackles(options: StacklesOptions = {}): Experience<StacklesConfiguration> {
  const scheduler = options.scheduler ?? defaultScheduler;
  const now = options.now ?? Date.now;

  let context: ExperienceContext<StacklesConfiguration> | undefined;
  let started = false;
  let phase: StacklesPublicState['phase'] = 'lobby';
  let level = 0;
  let world: World | undefined;
  let stopLoop: (() => void) | undefined;
  let lastNow = 0;
  let behindMs = 0;
  let sincePublish = 0;
  /** Insertion order = join order, which is the queue order. */
  const players = new Map<string, Player>();

  function current(): ExperienceContext<StacklesConfiguration> {
    if (!context) throw new ExperienceError('EXPERIENCE_NOT_READY', 'Stackles has no context');
    return context;
  }

  /** Read through a function: `phase` changes inside `stepOnce`, which control-flow analysis cannot see. */
  const isPlaying = () => phase === 'playing';
  const stageSize = () => current().configuration.playersOnStage;

  /** Lowest free player number within the stage size, or 0 when the stage is full. */
  function freeNumber(): number {
    const used = new Set([...players.values()].map((player) => player.n));
    for (let n = 1; n <= stageSize(); n += 1) if (!used.has(n)) return n;
    return 0;
  }

  function addParticipant(participantId: string): Player {
    let player = players.get(participantId);
    if (!player) {
      player = { n: freeNumber(), online: true, buttons: 0, seq: -1, lastInputTick: 0 };
      players.set(participantId, player);
      if (world && player.n > 0) addPlayer(world, player.n);
    }
    return player;
  }

  function numberOfBody(bodyId: number): number {
    return bodyId <= 8 ? bodyId : 0;
  }

  function publicState(): StacklesPublicState {
    const bodies = world?.bodies ?? [];
    return {
      phase,
      level,
      tick: world?.tick ?? 0,
      cam: Math.round((world?.cameraX ?? 0) * WIRE_SCALE),
      cp: world?.checkpoint ?? 0,
      open: world?.gateOpen ?? false,
      star: {
        x: Math.round((world?.star.x ?? 0) * WIRE_SCALE),
        y: Math.round((world?.star.y ?? 0) * WIRE_SCALE),
        held: world?.star.heldBy != null,
      },
      bodies: bodies.map((body) => ({
        id: body.id,
        x: Math.round(body.x * WIRE_SCALE),
        y: Math.round(body.y * WIRE_SCALE),
        d: body.intent,
        g: body.grounded,
        gh: body.ghost,
        en: body.entered,
      })),
      players: [...players].map(([id, player]) => ({ id, n: player.n, on: player.online })),
    };
  }

  function privateState(player: Player): StacklesPrivateState {
    return { n: player.n };
  }

  async function publishPlayerIfPresent(participantId: string, player: Player): Promise<void> {
    try {
      await current().updateParticipantState(participantId, privateState(player));
    } catch (error) {
      if (!isUnknownParticipant(error)) throw error;
    }
  }

  async function publishState(): Promise<void> {
    await current().updateState(publicState());
  }

  async function emitMoments(events: readonly WorldEvent[]): Promise<void> {
    for (const event of events) {
      const payload = toMoment(event, numberOfBody);
      if (payload) await current().emit({ type: STACKLES_EVENTS.moment, payload });
    }
  }

  function halt(): void {
    stopLoop?.();
    stopLoop = undefined;
  }

  function inputs(): Map<number, number> {
    const map = new Map<number, number>();
    for (const player of players.values()) {
      if (player.n > 0 && player.online) map.set(player.n, player.buttons);
    }
    return map;
  }

  /** One fixed step: physics, idle ghosts and, every third step, the state publication. */
  function stepOnce(target: World): { events: WorldEvent[]; publish: boolean } {
    const events = step(target, inputs());
    for (const player of players.values()) {
      const body = target.bodies.find((candidate) => candidate.id === player.n && !candidate.ghost);
      if (body && player.buttons === 0 && target.tick - player.lastInputTick > IDLE_STEPS) {
        setGhost(target, player.n, true);
      }
    }
    sincePublish += 1;
    const finished = target.complete;
    if (finished) phase = 'complete';
    const publish = finished || sincePublish >= PUBLISH_EVERY;
    if (publish) sincePublish = 0;
    return { events, publish };
  }

  function tick(): void {
    const target = world;
    if (!target || phase !== 'playing') return;
    const time = now();
    behindMs += time - lastNow;
    lastNow = time;
    const moments: WorldEvent[] = [];
    let publish = false;
    let steps = 0;
    while (behindMs >= STEP_MS - 1e-6 && steps < MAX_CATCH_UP && isPlaying()) {
      const result = stepOnce(target);
      moments.push(...result.events);
      publish ||= result.publish;
      behindMs -= STEP_MS;
      steps += 1;
    }
    if (steps === MAX_CATCH_UP) behindMs = 0;
    if (!isPlaying()) halt();
    if (!publish && moments.length === 0) return;
    void (async () => {
      await emitMoments(moments);
      if (publish) await publishState();
    })().catch(() => {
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

  function setInput(participantId: string, input: InputSetPayload): Promise<void> {
    const player = players.get(participantId);
    if (!player) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'unknown player');
    if (input.seq > player.seq) {
      player.seq = input.seq;
      player.buttons = input.buttons;
      if (world) {
        player.lastInputTick = world.tick;
        // Anyone who moves again after being a ghost for idling comes back.
        const body = world.bodies.find((candidate) => candidate.id === player.n);
        if (body?.ghost && player.online && player.n > 0) setGhost(world, player.n, false);
      }
    }
    return Promise.resolve();
  }

  async function startLevel(): Promise<void> {
    // A host action is always offered in the room settings; the game decides whether it applies now.
    if (phase === 'playing') throw new ExperienceError('COMMAND_NOT_ALLOWED', 'level in progress');
    if (![...players.values()].some((player) => player.n > 0)) {
      throw new ExperienceError('COMMAND_NOT_ALLOWED', 'nobody on stage');
    }
    const data = LEVELS[level % LEVELS.length];
    if (!data) throw new ExperienceError('EXPERIENCE_NOT_READY', 'no levels');
    level += 1;
    phase = 'playing';
    const onStage = [...players.values()]
      .filter((player) => player.n > 0)
      .map((player) => player.n);
    world = createWorld(data, onStage);
    for (const player of players.values()) {
      player.buttons = 0;
      player.lastInputTick = 0;
      if (player.n > 0 && !player.online) setGhost(world, player.n, true);
    }
    await current().emit({ type: STACKLES_EVENTS.levelStarted, payload: { level } });
    await publishState();
    startLoop();
  }

  async function resetLevel(): Promise<void> {
    halt();
    // Resetting a level in progress lets the next start replay it.
    if (phase === 'playing') level = Math.max(level - 1, 0);
    phase = 'lobby';
    world = undefined;
    for (const player of players.values()) player.buttons = 0;
    await publishState();
  }

  /** Fills a free stage slot with the participant who has waited longest. */
  async function promoteFromQueue(): Promise<void> {
    for (const [participantId, player] of players) {
      if (player.n > 0) continue;
      const n = freeNumber();
      if (n === 0) return;
      player.n = n;
      if (world) addPlayer(world, n);
      await publishPlayerIfPresent(participantId, player);
    }
  }

  async function join(participant: ParticipantInfo): Promise<void> {
    const player = addParticipant(participant.participantId);
    player.online = true;
    if (world && player.n > 0) setGhost(world, player.n, false);
    if (!started) return;
    await publishPlayerIfPresent(participant.participantId, player);
    await publishState();
  }

  return {
    initialize(received) {
      context = received;
      for (const participant of received.participants) addParticipant(participant.participantId);
      return Promise.resolve();
    },

    async start() {
      started = true;
      await publishState();
      for (const [participantId, player] of players) {
        await publishPlayerIfPresent(participantId, player);
      }
    },

    handleCommand(command) {
      switch (command.type) {
        case STACKLES_COMMANDS.inputSet:
          // Payload already validated and normalised by the Runtime with `inputSetPayloadSchema` (ADR-0007).
          return setInput(participantOf(command), command.payload as InputSetPayload);
        case STACKLES_COMMANDS.levelStart:
          return startLevel();
        case STACKLES_COMMANDS.levelReset:
          return resetLevel();
        default:
          throw new ExperienceError('INVALID_COMMAND', command.type);
      }
    },

    participantJoined: join,
    participantReconnected: join,
    async participantDisconnected(participantId) {
      const player = players.get(participantId);
      if (!player) return;
      player.online = false;
      player.buttons = 0;
      if (world && player.n > 0) setGhost(world, player.n, true);
      if (started) await publishState();
    },
    async participantLeft(participantId) {
      const player = players.get(participantId);
      players.delete(participantId);
      if (world && player && player.n > 0) {
        await emitMoments(removePlayer(world, player.n));
      }
      await promoteFromQueue();
      if (started) await publishState();
    },

    stop() {
      halt();
      started = false;
      return Promise.resolve();
    },

    dispose() {
      halt();
      started = false;
      players.clear();
      world = undefined;
      context = undefined;
      return Promise.resolve();
    },
  };
}
