// Template server module: all authority lives here. The phone sends only the intention (a tap); the server
// decides whether it counts, keeps the score and publishes the result. State lives only in instance memory and
// is published only through the SDK context.
import {
  ExperienceError,
  type Experience,
  type ExperienceCommand,
  type ExperienceContext,
  type ParticipantInfo,
} from '@vuoo/experience-sdk';

import {
  TEMPLATE_COMMANDS,
  TEMPLATE_EVENTS,
  type RoundResetPayload,
  type TemplateConfiguration,
  type TemplatePrivateState,
  type TemplatePublicState,
} from '../contracts.js';
import { acceptTap, rankingOf } from '../rules/taps.js';

interface Player {
  nickname: string;
  online: boolean;
  taps: number;
  /** Instants (server ms) of the taps inside the last second. */
  recent: number[];
}

export interface TemplateOptions {
  /** Server clock in integer ms; tests pass a controlled one. Default: `Date.now`. */
  now?: () => number;
}

/** The participant left the room while the experience was publishing: nobody to send to. */
function isUnknownParticipant(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'UNKNOWN_PARTICIPANT';
}

export function createTemplate(options: TemplateOptions = {}): Experience<TemplateConfiguration> {
  const now = options.now ?? (() => Date.now());

  let context: ExperienceContext<TemplateConfiguration> | undefined;
  let running = false;
  let roundNumber = 1;
  const players = new Map<string, Player>();

  function current(): ExperienceContext<TemplateConfiguration> {
    if (!context) throw new ExperienceError('EXPERIENCE_NOT_READY', 'template without context');
    return context;
  }

  function seat(participant: ParticipantInfo): Player {
    const known = players.get(participant.participantId);
    if (known) {
      known.nickname = participant.nickname;
      known.online = true;
      return known;
    }
    const player: Player = { nickname: participant.nickname, online: true, taps: 0, recent: [] };
    players.set(participant.participantId, player);
    return player;
  }

  function publicState(): TemplatePublicState {
    const rows = [...players.values()].map(({ nickname, taps, online }) => ({
      nickname,
      taps,
      online,
    }));
    return {
      roundNumber,
      total: rows.reduce((sum, row) => sum + row.taps, 0),
      players: rows.length,
      ranking: rankingOf(rows),
    };
  }

  // Publishes on every change, which is fine at this rate. A game with fast input publishes from a tick
  // instead, only when something changed (see TypeShot `TICK_MS`).
  async function publish(): Promise<void> {
    if (running) await current().updateState(publicState());
  }

  async function publishPrivate(participantId: string): Promise<void> {
    const player = players.get(participantId);
    if (!running || !player) return;
    const state: TemplatePrivateState = { roundNumber, taps: player.taps };
    try {
      await current().updateParticipantState(participantId, state);
    } catch (error) {
      if (!isUnknownParticipant(error)) throw error;
    }
  }

  async function publishAll(): Promise<void> {
    await publish();
    for (const participantId of players.keys()) await publishPrivate(participantId);
  }

  async function tap(command: ExperienceCommand): Promise<void> {
    if (command.actor.role !== 'participant') throw new ExperienceError('COMMAND_NOT_ALLOWED');
    const { participantId } = command.actor;
    const player = players.get(participantId);
    if (!player) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'unknown participant');
    const recent = acceptTap(player.recent, now());
    if (!recent) throw new ExperienceError('COMMAND_NOT_ALLOWED', 'too many taps');
    player.recent = recent;
    player.taps += 1;
    await publish();
    await publishPrivate(participantId);
  }

  async function resetRound(): Promise<void> {
    roundNumber += 1;
    for (const [participantId, player] of players) {
      if (!player.online) players.delete(participantId);
      player.taps = 0;
      player.recent = [];
    }
    const payload: RoundResetPayload = { roundNumber };
    await current().emit({ type: TEMPLATE_EVENTS.roundReset, payload });
    await publishAll();
  }

  return {
    initialize(ctx) {
      context = ctx;
      for (const participant of ctx.participants) seat(participant);
      return Promise.resolve();
    },

    // Runs when the room opens, possibly with nobody in it (ADR-0008).
    async start() {
      running = true;
      await publishAll();
    },

    async handleCommand(command) {
      if (!running) throw new ExperienceError('EXPERIENCE_NOT_READY');
      // The Runtime already checked the type, the actor and the payload schema; here only the game rules.
      switch (command.type) {
        case TEMPLATE_COMMANDS.tap:
          return tap(command);
        case TEMPLATE_COMMANDS.roundReset:
          return resetRound();
        default:
          throw new ExperienceError('INVALID_COMMAND', `unknown command ${command.type}`);
      }
    },

    async participantJoined(participant) {
      seat(participant);
      await publish();
      await publishPrivate(participant.participantId);
    },

    async participantLeft(participantId) {
      players.delete(participantId);
      await publish();
    },

    async participantDisconnected(participantId) {
      const player = players.get(participantId);
      if (player) player.online = false;
      await publish();
    },

    // The private state is enough for a phone to resume after reconnecting.
    async participantReconnected(participant) {
      seat(participant);
      await publish();
      await publishPrivate(participant.participantId);
    },

    stop() {
      running = false;
      return Promise.resolve();
    },

    dispose() {
      running = false;
      players.clear();
      return Promise.resolve();
    },
  };
}
