// Phone side of a TypeShot round, without DOM: rebuilds the round from the server's private state, runs the same
// deterministic simulation as the server for feel, timestamps keys and batches them for `typeshot.keys.typed`.
// The server replays the keys and stays the authority; when it drops a key the phone rebuilds from its log.
import type { ExperienceUiInstanceStatus } from '@vuoo/experience-sdk/client';

import {
  typeshotConfigurationSchema,
  type TypedKey,
  type TypeshotConfiguration,
  type TypeshotPrivateState,
} from '../contracts.js';
import { buildSchedule, type Schedule } from '../rules/schedule.js';
import {
  applyKey,
  isLetter,
  letterOf,
  phaseAt,
  replay,
  type RoundState,
  type SimulationFact,
} from '../rules/simulation.js';
import type { Repertoire } from '../rules/words.js';

/** The server drops keys closer than this (MIN_KEY_GAP_MS); the phone spaces them itself. */
export const KEY_GAP_MS = 20;
/** Most keys per `typeshot.keys.typed` command (contract limit). */
export const MAX_BATCH = 16;
/**
 * When rebuilding a round the phone did not start (reload, second tab), its clock is estimated from the server's
 * start instant minus this margin, so a phone clock slightly ahead never sends keys from the future.
 */
export const RESUME_MARGIN_MS = 300;

export type ControllerScreen = 'waiting' | 'playing' | 'paused' | 'ended';

export function screenFor(status: ExperienceUiInstanceStatus): ControllerScreen {
  switch (status) {
    case 'RUNNING':
      return 'playing';
    case 'PAUSED':
      return 'paused';
    case 'FINISHED':
    case 'STOPPED':
      return 'ended';
    case 'NOT_STARTED':
    case 'LOADED':
    case 'READY':
      return 'waiting';
  }
}

/** Normalized configuration from the snapshot; the defaults when the server did not send it. */
export function configurationOf(raw: unknown): TypeshotConfiguration {
  const parsed = typeshotConfigurationSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : typeshotConfigurationSchema.parse({});
}

export interface LocalRound {
  seed: number;
  schedule: Schedule;
  state: RoundState;
  /** Local instant (ms, monotonic clock) that corresponds to `at = 0` of the round. */
  zero: number;
  /** Keys applied locally and not yet sent. */
  pending: TypedKey[];
  /** Keys the server has decided on so far (accepted plus dropped), from the last private state. */
  dropped: number;
  /** Timestamp of the last key applied locally. */
  lastAt: number | null;
}

export interface SyncInput {
  current: LocalRound | null;
  privateState: TypeshotPrivateState | null;
  configuration: TypeshotConfiguration;
  repertoire: Repertoire;
  /** Monotonic local clock now (`performance.now()`). */
  nowLocal: number;
  /** Wall clock now (`Date.now()`), only to estimate the clock of a round this phone did not start. */
  nowEpoch: number;
  /** True right after this phone sent `typeshot.game.start`: the round starts now. */
  startedHere: boolean;
}

export interface SyncResult {
  round: LocalRound | null;
  /** The server dropped keys, so the round was rebuilt from its log. */
  resynced: boolean;
}

/** Follows the private state: a new seed starts a new local round, dropped keys rebuild it from the server log. */
export function syncRound(input: SyncInput): SyncResult {
  const server = input.privateState?.round ?? null;
  if (!server) return { round: null, resynced: false };
  const { current } = input;

  if (current?.seed === server.seed) {
    if (server.dropped <= current.dropped) return { round: current, resynced: false };
    const state = replay(current.schedule, server.keys);
    for (const key of current.pending) applyKey(state, key.key, key.at);
    return { round: { ...current, state, dropped: server.dropped }, resynced: true };
  }

  const schedule = buildSchedule(
    server.seed,
    { wordsPerGame: input.configuration.wordsPerGame },
    input.repertoire,
  );
  const state = replay(schedule, server.keys);
  const lastServerAt = server.keys.at(-1)?.[1] ?? 0;
  const elapsed = input.startedHere
    ? 0
    : Math.max(lastServerAt, input.nowEpoch - server.startedAt - RESUME_MARGIN_MS);
  return {
    round: {
      seed: server.seed,
      schedule,
      state,
      zero: input.nowLocal - elapsed,
      pending: [],
      dropped: server.dropped,
      lastAt: server.keys.length > 0 ? lastServerAt : null,
    },
    resynced: false,
  };
}

/** Round clock now, in ms since the round started. */
export const roundTime = (round: LocalRound, nowLocal: number): number =>
  Math.max(0, Math.floor(nowLocal - round.zero));

/**
 * Applies one key locally and queues it for the server. Keys outside the playing phase and non-letters are not
 * sent (the server would ignore them anyway).
 */
export function typeKey(round: LocalRound, raw: string, nowLocal: number): SimulationFact[] {
  const key = letterOf(raw);
  if (!isLetter(key)) return [];
  let at = Math.max(roundTime(round, nowLocal), round.state.time);
  if (round.lastAt !== null) at = Math.max(at, round.lastAt + KEY_GAP_MS);
  if (phaseAt(round.state, at) !== 'playing') return [];
  round.lastAt = at;
  round.pending.push({ key, at });
  return applyKey(round.state, key, at);
}

/** Takes the next batch to send (at most MAX_BATCH keys, oldest first). */
export const takeBatch = (round: LocalRound): TypedKey[] => round.pending.splice(0, MAX_BATCH);

/** Words resolved so far (destroyed or escaped), for the progress bar. */
export const wordsDone = (state: RoundState): number =>
  state.words.filter((word) => word.status === 'destroyed' || word.status === 'escaped').length;
