import type { ExperienceCommand, ParticipantInfo } from '@vuoo/experience-sdk';
import { createTestContext } from '@vuoo/experience-sdk/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PT_BR_REPERTOIRE } from '../content/pt-br-words.js';
import {
  TYPESHOT_COMMANDS,
  TYPESHOT_EVENTS,
  typeshotPrivateStateSchema,
  typeshotPublicStateSchema,
  type TypeshotConfiguration,
} from '../contracts.js';
import { buildSchedule, maxScore, type Schedule } from '../rules/schedule.js';
import { advance, applyKey, createRound, replay, summaryOf } from '../rules/simulation.js';
import {
  createTypeshot,
  EARLY_MS,
  MAX_KEYS_PER_SECOND,
  MIN_KEY_GAP_MS,
  TICK_FULL_RATE_PLAYERS,
  TICK_MS,
} from './typeshot.js';

const ana = { participantId: 'p-ana', nickname: 'Ana' };
const bia = { participantId: 'p-bia', nickname: 'Bia' };
const caio = { participantId: 'p-caio', nickname: 'Caio' };
const host = { role: 'host' } as const;
const asParticipant = (participantId: string) => ({ role: 'participant', participantId }) as const;

const configuration: TypeshotConfiguration = {
  wordsPerGame: 5,
  lateToleranceMs: 500,
};
/** Server clock at START (epoch ms). */
const T0 = 1_700_000_000_000;
/** Interval between the keys of a crafted perfect run. */
const STEP_MS = 50;

type Keys = [string, number][];

/** Randomness that returns the given values in order and 0.5 afterwards. */
function scripted(...values: number[]): () => number {
  return () => values.shift() ?? 0.5;
}

/**
 * Keys of a perfect run: every word typed in schedule order, one letter every STEP_MS from the
 * instant it spawns. Built on the same simulation the server replays.
 */
function perfectKeys(schedule: Schedule): Keys {
  const local = createRound(schedule);
  const keys: Keys = [];
  for (const scheduled of schedule.words) {
    const spawnAt = local.words[scheduled.index]?.spawnAt ?? local.nextSpawnAt ?? 0;
    let at = Math.max(spawnAt, local.time + STEP_MS);
    for (const letter of Array.from(scheduled.word)) {
      applyKey(local, letter, at);
      keys.push([letter, at]);
      at += STEP_MS;
    }
  }
  return keys;
}

/** Instant of the last key of a batch. */
function lastAt(keys: Keys): number {
  const last = keys.at(-1);
  if (!last) throw new Error('empty key batch');
  return last[1];
}

/** Scheduled word by index, failing loudly when the schedule is shorter. */
function wordAt(schedule: Schedule, index: number) {
  const word = schedule.words[index];
  if (!word) throw new Error(`no word ${String(index)} in the schedule`);
  return word;
}

/** The phone flushes its key batch this often, or at 16 keys. */
const FLUSH_MS = 150;

/** Splits a key log into the batches a phone would send: at most 16 keys spanning FLUSH_MS. */
function batches(keys: Keys): Keys[] {
  const out: Keys[] = [];
  let current: Keys = [];
  for (const entry of keys) {
    const first = current[0];
    if (current.length === 16 || (first && entry[1] - first[1] > FLUSH_MS)) {
      out.push(current);
      current = [];
    }
    current.push(entry);
  }
  if (current.length) out.push(current);
  return out;
}

/** Instant of the first fact of the given kind in a silent round, from the simulation itself. */
function silentInstant(schedule: Schedule, kind: 'escaped' | 'finished'): number {
  const probe = createRound(schedule);
  const facts = advance(probe, 10_000_000);
  const fact = facts.find((candidate) => candidate.kind === kind);
  if (!fact) throw new Error(`no ${kind} fact in a silent round`);
  return fact.at;
}

interface RunningOptions {
  random?: () => number;
  participants?: ParticipantInfo[];
  configuration?: TypeshotConfiguration;
}

async function running(options: RunningOptions = {}) {
  let clock = T0;
  const config = options.configuration ?? configuration;
  const typeshot = createTypeshot({
    random: options.random ?? scripted(),
    now: () => clock,
  });
  const { context, recorded } = createTestContext({
    locale: 'pt-BR',
    configuration: config,
    participants: options.participants ?? [ana, bia],
    capabilities: ['multiplayer', 'controller'],
  });
  await typeshot.initialize(context);
  await typeshot.start();
  let counter = 0;
  const send = (
    type: string,
    payload: unknown,
    actor: ExperienceCommand['actor'] = asParticipant(ana.participantId),
  ) => typeshot.handleCommand({ type, commandId: `c-${String(++counter)}`, actor, payload });
  const lastPublic = () => typeshotPublicStateSchema.parse(recorded.states.at(-1));
  const lastPrivate = (participantId = ana.participantId) =>
    typeshotPrivateStateSchema.parse(recorded.participantStates.get(participantId)?.at(-1));
  const privateCount = (participantId = ana.participantId) =>
    recorded.participantStates.get(participantId)?.length ?? 0;
  const eventsOf = (type: string) => recorded.events.filter((event) => event.type === type);
  /** Moves the server clock and the fake timers together, so the tick fires. */
  const elapse = async (ms: number) => {
    clock += ms;
    await vi.advanceTimersByTimeAsync(ms);
  };
  /** Starts a round for the participant and rebuilds its schedule from the published seed. */
  const startGame = async (participantId = ana.participantId) => {
    await send(TYPESHOT_COMMANDS.gameStart, {}, asParticipant(participantId));
    const round = lastPrivate(participantId).round;
    if (!round) throw new Error('game.start published no round');
    const schedule = buildSchedule(
      round.seed,
      { wordsPerGame: config.wordsPerGame },
      PT_BR_REPERTOIRE,
    );
    return { seed: round.seed, startedAt: round.startedAt, schedule };
  };
  /**
   * Sends keys batched as the phone does (flushed every FLUSH_MS or at 16 keys), with the server
   * clock at the last key of each batch (no ticks).
   */
  const typeKeys = async (startedAt: number, keys: Keys, participantId = ana.participantId) => {
    for (const batch of batches(keys)) {
      clock = Math.max(clock, startedAt + lastAt(batch));
      await send(
        TYPESHOT_COMMANDS.keysTyped,
        { keys: batch.map(([key, at]) => ({ key, at })) },
        asParticipant(participantId),
      );
    }
  };
  /** Starts and plays a perfect round for the participant; returns the local replay summary. */
  const playPerfectRound = async (participantId = ana.participantId) => {
    const { startedAt, schedule } = await startGame(participantId);
    const keys = perfectKeys(schedule);
    await typeKeys(startedAt, keys, participantId);
    return { schedule, keys, summary: summaryOf(replay(schedule, keys)) };
  };
  return {
    typeshot,
    recorded,
    context,
    send,
    lastPublic,
    lastPrivate,
    privateCount,
    eventsOf,
    elapse,
    setClock: (value: number) => {
      clock = value;
    },
    startGame,
    typeKeys,
    playPerfectRound,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('TypeShot on the server: lifecycle and presence', () => {
  it('START publishes the empty public state and one private state per initial participant', async () => {
    const { recorded, lastPublic, lastPrivate } = await running();
    expect(recorded.states).toHaveLength(1);
    expect(lastPublic()).toEqual({
      roundNumber: 1,
      ranking: [
        {
          id: ana.participantId,
          nick: 'Ana',
          c: 0,
          s: 0,
          st: 'idle',
          on: true,
          score: 0,
          best: 0,
          words: 0,
          missed: 0,
          acc: 100,
        },
        {
          id: bia.participantId,
          nick: 'Bia',
          c: 1,
          s: 1,
          st: 'idle',
          on: true,
          score: 0,
          best: 0,
          words: 0,
          missed: 0,
          acc: 100,
        },
      ],
      stats: { kills: 0, categories: {}, patterns: {}, recent: [] },
    });
    expect(lastPrivate(ana.participantId)).toEqual({
      look: { c: 0, s: 0 },
      roundNumber: 1,
      round: null,
      last: null,
      best: null,
    });
    expect(lastPrivate(bia.participantId).look).toEqual({ c: 1, s: 1 });
    expect(recorded.events).toEqual([]);
  });

  it('assigns looks by join order and keeps them across disconnection and reconnection', async () => {
    const { typeshot, lastPrivate, privateCount, elapse, lastPublic } = await running();
    await typeshot.participantJoined?.(caio);
    expect(lastPrivate(caio.participantId).look).toEqual({ c: 2, s: 2 });

    await typeshot.participantDisconnected?.(ana.participantId);
    await elapse(TICK_MS);
    expect(lastPublic().ranking.find((entry) => entry.id === ana.participantId)?.on).toBe(false);

    const before = privateCount(ana.participantId);
    await typeshot.participantReconnected?.(ana);
    expect(privateCount(ana.participantId)).toBe(before + 1);
    expect(lastPrivate(ana.participantId).look).toEqual({ c: 0, s: 0 });
    await elapse(TICK_MS);
    expect(lastPublic().ranking.find((entry) => entry.id === ana.participantId)?.on).toBe(true);
  });

  it('a participant who left disappears from the ranking and gets a new look when joining again', async () => {
    const { typeshot, lastPublic, lastPrivate, elapse } = await running();
    await typeshot.participantLeft?.(bia.participantId);
    // Published at once, without waiting for the next tick, and no trace of the nickname is left (ADR-0012).
    expect(lastPublic().ranking.map((entry) => entry.id)).toEqual([ana.participantId]);
    expect(JSON.stringify(lastPublic())).not.toContain('Bia');
    await elapse(TICK_MS);
    expect(lastPublic().ranking.map((entry) => entry.id)).toEqual([ana.participantId]);
    await typeshot.participantJoined?.(bia);
    expect(lastPrivate(bia.participantId).look).toEqual({ c: 2, s: 2 });
  });

  it('a join before START does not publish; START publishes everyone present', async () => {
    const typeshot = createTypeshot({ random: scripted(), now: () => T0 });
    const { context, recorded } = createTestContext({
      locale: 'pt-BR',
      configuration,
      participants: [],
    });
    await typeshot.initialize(context);
    await typeshot.participantJoined?.(ana);
    expect(recorded.participantStates.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    await typeshot.start();
    expect(recorded.participantStates.get(ana.participantId)).toHaveLength(1);
    await typeshot.dispose();
  });

  it('has no word repertoire for a locale without a content pack', async () => {
    const typeshot = createTypeshot({ random: scripted(), now: () => T0 });
    const { context } = createTestContext({ locale: 'en-GB', configuration, participants: [ana] });
    await typeshot.initialize(context);
    await typeshot.start();
    await expect(
      typeshot.handleCommand({
        type: 'typeshot.game.start',
        commandId: 'c-1',
        actor: asParticipant(ana.participantId),
        payload: {},
      }),
    ).rejects.toMatchObject({ code: 'EXPERIENCE_NOT_READY' });
    await typeshot.dispose();
  });

  it('swallows UNKNOWN_PARTICIPANT when publishing to someone who already left', async () => {
    const typeshot = createTypeshot({ random: scripted(), now: () => T0 });
    const { context } = createTestContext({ locale: 'pt-BR', configuration, participants: [ana] });
    const failing = {
      ...context,
      updateParticipantState: () =>
        Promise.reject(Object.assign(new Error('gone'), { code: 'UNKNOWN_PARTICIPANT' })),
    };
    await typeshot.initialize(failing);
    await expect(typeshot.start()).resolves.toBeUndefined();
    await expect(typeshot.participantJoined?.(bia)).resolves.toBeUndefined();
    await typeshot.dispose();
  });

  it('clears the tick interval on stop and on dispose, both idempotent', async () => {
    const first = await running();
    expect(vi.getTimerCount()).toBe(1);
    await first.typeshot.stop();
    expect(vi.getTimerCount()).toBe(0);
    await first.typeshot.stop();
    await first.typeshot.dispose();
    await first.typeshot.dispose();

    const second = await running();
    expect(vi.getTimerCount()).toBe(1);
    await second.typeshot.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await second.typeshot.dispose();
  });

  it('after STOP nothing is published any more', async () => {
    const { typeshot, startGame, recorded, elapse } = await running();
    await startGame();
    const states = recorded.states.length;
    await typeshot.stop();
    await elapse(TICK_MS * 4);
    expect(recorded.states).toHaveLength(states);
  });

  it('rejects unknown types and commands without a participant with INVALID_COMMAND', async () => {
    const { send } = await running();
    await expect(send('typeshot.other', {})).rejects.toMatchObject({ code: 'INVALID_COMMAND' });
    await expect(send(TYPESHOT_COMMANDS.gameStart, {}, host)).rejects.toMatchObject({
      code: 'INVALID_COMMAND',
    });
  });
});

describe('TypeShot on the server: rounds', () => {
  it('game.start publishes a round whose schedule is rebuilt from the seed; the tick then publishes the ranking', async () => {
    const { lastPrivate, lastPublic, recorded, privateCount, elapse, startGame } = await running();
    const { seed, startedAt, schedule } = await startGame();
    expect(startedAt).toBe(T0);
    expect(lastPrivate()).toEqual({
      look: { c: 0, s: 0 },
      roundNumber: 1,
      round: { seed, startedAt: T0, keys: [], accepted: 0, dropped: 0, finished: false },
      last: null,
      best: null,
    });
    expect(schedule.words).toHaveLength(configuration.wordsPerGame);
    // The public state waits for the tick.
    expect(recorded.states).toHaveLength(1);
    const privates = privateCount();
    await elapse(TICK_MS);
    expect(recorded.states).toHaveLength(2);
    expect(lastPublic().ranking[0]).toMatchObject({ id: ana.participantId, st: 'playing' });
    // A tick without facts publishes neither again.
    await elapse(TICK_MS * 2);
    expect(recorded.states).toHaveLength(2);
    expect(privateCount()).toBe(privates);
  });

  it('a perfect run replayed from the keys stays within maxScore, emits one event per word and one at the end', async () => {
    const { lastPrivate, lastPublic, eventsOf, elapse, playPerfectRound, send } = await running();
    const { schedule, keys, summary } = await playPerfectRound();
    expect(summary.score).toBeGreaterThan(0);
    expect(summary.score).toBeLessThanOrEqual(maxScore(schedule));
    expect(summary).toMatchObject({ words: 5, missed: 0, accuracy: 100 });

    expect(lastPrivate()).toMatchObject({
      round: { keys, accepted: keys.length, dropped: 0, finished: true },
      last: summary,
      best: summary,
    });
    const destroyed = eventsOf(TYPESHOT_EVENTS.wordDestroyed);
    expect(destroyed.map((event) => (event.payload as { word: string }).word)).toEqual(
      schedule.words.map((word) => word.word),
    );
    expect(destroyed[0]?.payload).toMatchObject({
      participantId: ana.participantId,
      level: wordAt(schedule, 0).level,
      msPerLetter: STEP_MS,
    });
    expect(eventsOf(TYPESHOT_EVENTS.gameFinished)).toEqual([
      {
        type: TYPESHOT_EVENTS.gameFinished,
        payload: {
          participantId: ana.participantId,
          score: summary.score,
          words: 5,
          missed: 0,
          accuracy: 100,
        },
      },
    ]);

    await elapse(TICK_MS);
    const publicState = lastPublic();
    expect(publicState.ranking[0]).toMatchObject({
      id: ana.participantId,
      st: 'over',
      score: summary.score,
      best: summary.score,
      words: 5,
      missed: 0,
      acc: 100,
    });
    expect(publicState.stats.kills).toBe(5);
    expect(publicState.stats.recent).toHaveLength(4);
    expect(publicState.stats.recent[0]).toEqual({
      nick: 'Ana',
      word: wordAt(schedule, 4).word,
      ms: STEP_MS,
    });
    expect(
      Object.values(publicState.stats.categories).reduce((n, e) => n + e.n, 0),
    ).toBeGreaterThan(0);

    // A finished round accepts no more keys.
    await expect(
      send(TYPESHOT_COMMANDS.keysTyped, { keys: [{ key: 'a', at: lastAt(keys) + 100 }] }),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
  });

  it('the best of several rounds is kept while last follows the latest round', async () => {
    const { lastPrivate, startGame, typeKeys, playPerfectRound } = await running({
      random: scripted(0.2, 0.7),
    });
    const first = await playPerfectRound();
    // Second round: only the first word is typed.
    const { startedAt, schedule } = await startGame();
    const keys = perfectKeys(schedule).slice(0, Array.from(wordAt(schedule, 0).word).length);
    await typeKeys(startedAt, keys);
    expect(lastPrivate().round).toMatchObject({ accepted: keys.length, finished: false });
    expect(lastPrivate().best).toEqual(first.summary);
  });

  it('game.start on an active round replaces it with a new seed and an empty key log', async () => {
    const { lastPrivate, startGame, typeKeys, eventsOf } = await running({
      random: scripted(0.1, 0.9),
    });
    const first = await startGame();
    await typeKeys(first.startedAt, perfectKeys(first.schedule).slice(0, 2));
    const second = await startGame();
    expect(second.seed).not.toBe(first.seed);
    expect(lastPrivate().round).toEqual({
      seed: second.seed,
      startedAt: second.startedAt,
      keys: [],
      accepted: 0,
      dropped: 0,
      finished: false,
    });
    expect(eventsOf(TYPESHOT_EVENTS.gameFinished)).toEqual([]);
  });

  it('keys without a round are refused with COMMAND_NOT_ALLOWED', async () => {
    const { send } = await running();
    await expect(
      send(TYPESHOT_COMMANDS.keysTyped, { keys: [{ key: 'a', at: 0 }] }),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
  });
});

describe('TypeShot on the server: key validation', () => {
  it('a key ahead of the server clock refuses the whole batch and applies nothing', async () => {
    const { send, setClock, startGame, lastPrivate, privateCount } = await running();
    const { startedAt } = await startGame();
    const privates = privateCount();
    setClock(startedAt + 2400);
    await expect(
      send(TYPESHOT_COMMANDS.keysTyped, {
        keys: [
          { key: 'a', at: 2400 },
          { key: 'a', at: 2400 + EARLY_MS + 1 },
        ],
      }),
    ).rejects.toMatchObject({ code: 'INVALID_COMMAND' });
    expect(privateCount()).toBe(privates);
    // Had the first key been applied, the clock would be at 2400 and this one would be stale.
    await send(TYPESHOT_COMMANDS.keysTyped, { keys: [{ key: 'a', at: 2390 }] });
    expect(lastPrivate().round).toMatchObject({ keys: [['a', 2390]], accepted: 1, dropped: 0 });
    // A key exactly at the early margin is fine.
    await send(TYPESHOT_COMMANDS.keysTyped, { keys: [{ key: 'a', at: 2400 + EARLY_MS }] });
    expect(lastPrivate().round).toMatchObject({
      keys: [
        ['a', 2390],
        ['a', 2400 + EARLY_MS],
      ],
      accepted: 2,
      dropped: 0,
    });
  });

  it('a key earlier than the simulation clock is dropped and the drop is published', async () => {
    const { send, setClock, startGame, lastPrivate, privateCount } = await running();
    const { startedAt } = await startGame();
    const privates = privateCount();
    setClock(startedAt + 2400);
    await send(TYPESHOT_COMMANDS.keysTyped, { keys: [{ key: 'a', at: 2400 }] });
    // One private publication per batch, whatever happened to its keys.
    expect(privateCount()).toBe(privates + 1);
    await send(TYPESHOT_COMMANDS.keysTyped, { keys: [{ key: 'a', at: 2300 }] });
    expect(privateCount()).toBe(privates + 2);
    expect(lastPrivate().round).toMatchObject({
      keys: [['a', 2400]],
      accepted: 1,
      dropped: 1,
    });
  });

  it('a key closer than MIN_KEY_GAP_MS to the previous accepted key is dropped', async () => {
    const { send, setClock, startGame, lastPrivate } = await running();
    const { startedAt } = await startGame();
    // Within the late tolerance (500 ms) of every key below.
    setClock(startedAt + 2500);
    await send(TYPESHOT_COMMANDS.keysTyped, {
      keys: [
        { key: 'a', at: 2400 },
        { key: 'a', at: 2400 + MIN_KEY_GAP_MS - 1 },
        { key: 'a', at: 2400 + MIN_KEY_GAP_MS },
      ],
    });
    expect(lastPrivate().round).toMatchObject({
      keys: [
        ['a', 2400],
        ['a', 2400 + MIN_KEY_GAP_MS],
      ],
      accepted: 2,
      dropped: 1,
    });
  });

  it('more than MAX_KEYS_PER_SECOND keys inside a sliding second are dropped', async () => {
    const { startGame, typeKeys, lastPrivate } = await running();
    const { startedAt } = await startGame();
    const burst: Keys = Array.from({ length: MAX_KEYS_PER_SECOND }, (_, i) => ['a', 2400 + i * 25]);
    await typeKeys(startedAt, burst);
    expect(lastPrivate().round).toMatchObject({ accepted: MAX_KEYS_PER_SECOND, dropped: 0 });
    // The 21st key within the same second is dropped...
    const overflowAt = 2400 + MAX_KEYS_PER_SECOND * 25;
    await typeKeys(startedAt, [['a', overflowAt]]);
    expect(lastPrivate().round).toMatchObject({ accepted: MAX_KEYS_PER_SECOND, dropped: 1 });
    // ...and once the first key leaves the window, the next one is accepted.
    await typeKeys(startedAt, [['a', 2400 + 1000]]);
    expect(lastPrivate().round).toMatchObject({ accepted: MAX_KEYS_PER_SECOND + 1, dropped: 1 });
  });

  it('the tick advances a silent round to the late horizon: keys older than that are dropped', async () => {
    const { startGame, elapse, send, lastPrivate } = await running();
    const { startedAt } = await startGame();
    // Clock at 4000 ms: the horizon is 4000 - 500 = 3500.
    await elapse(4000);
    expect(startedAt + 4000).toBe(T0 + 4000);
    await send(TYPESHOT_COMMANDS.keysTyped, {
      keys: [
        { key: 'a', at: 3499 },
        { key: 'a', at: 3500 },
      ],
    });
    expect(lastPrivate().round).toMatchObject({ keys: [['a', 3500]], accepted: 1, dropped: 1 });
  });

  it('a key batch moves the late horizon itself: the bound holds between ticks', async () => {
    const { startGame, setClock, send, lastPrivate } = await running();
    const { startedAt } = await startGame();
    // Clock at 4000 ms without any tick: the horizon is still 4000 - 500 = 3500.
    setClock(startedAt + 4000);
    await send(TYPESHOT_COMMANDS.keysTyped, {
      keys: [
        { key: 'a', at: 3499 },
        { key: 'a', at: 3500 },
      ],
    });
    expect(lastPrivate().round).toMatchObject({ keys: [['a', 3500]], accepted: 1, dropped: 1 });
  });
});

describe('TypeShot on the server: tick', () => {
  it('detects the escapes and the end of a silent round, publishing public state and the final private state', async () => {
    const { startGame, elapse, lastPublic, lastPrivate, eventsOf, privateCount } = await running();
    const { schedule } = await startGame();
    const privates = privateCount();
    const escapeAt = silentInstant(schedule, 'escaped');
    const finishAt = silentInstant(schedule, 'finished');

    await elapse(escapeAt + configuration.lateToleranceMs);
    expect(lastPublic().ranking[0]).toMatchObject({
      id: ana.participantId,
      st: 'playing',
      missed: 1,
    });
    expect(privateCount()).toBe(privates);
    expect(eventsOf(TYPESHOT_EVENTS.gameFinished)).toEqual([]);

    await elapse(finishAt - escapeAt);
    expect(lastPublic().ranking[0]).toMatchObject({
      st: 'over',
      score: 0,
      words: 0,
      missed: 5,
      acc: 100,
    });
    expect(eventsOf(TYPESHOT_EVENTS.gameFinished)).toEqual([
      {
        type: TYPESHOT_EVENTS.gameFinished,
        payload: { participantId: ana.participantId, score: 0, words: 0, missed: 5, accuracy: 100 },
      },
    ]);
    expect(privateCount()).toBe(privates + 1);
    expect(lastPrivate()).toMatchObject({
      round: { finished: true },
      last: { score: 0, words: 0, missed: 5 },
      best: { score: 0 },
    });
  });

  it('publishes the public state every other tick above TICK_FULL_RATE_PLAYERS players', async () => {
    const crowd = Array.from({ length: TICK_FULL_RATE_PLAYERS + 1 }, (_, i) => ({
      participantId: `p-${String(i)}`,
      nickname: `Player ${String(i)}`,
    }));
    const { startGame, elapse, recorded } = await running({ participants: crowd });
    await startGame('p-0');
    const states = recorded.states.length;
    await elapse(TICK_MS);
    expect(recorded.states).toHaveLength(states);
    await elapse(TICK_MS);
    expect(recorded.states).toHaveLength(states + 1);
  });
});

describe('TypeShot on the server: round reset', () => {
  it('bumps the round, drops offline players, zeroes bests and stats and publishes everything', async () => {
    const {
      typeshot,
      send,
      playPerfectRound,
      lastPublic,
      lastPrivate,
      privateCount,
      eventsOf,
      recorded,
    } = await running();
    await playPerfectRound();
    await typeshot.participantDisconnected?.(bia.participantId);
    const biaPrivates = privateCount(bia.participantId);

    await send(TYPESHOT_COMMANDS.roundReset, {}, host);
    expect(eventsOf(TYPESHOT_EVENTS.roundReset)).toEqual([
      { type: TYPESHOT_EVENTS.roundReset, payload: { roundNumber: 2 } },
    ]);
    expect(lastPublic()).toEqual({
      roundNumber: 2,
      ranking: [
        {
          id: ana.participantId,
          nick: 'Ana',
          c: 0,
          s: 0,
          st: 'idle',
          on: true,
          score: 0,
          best: 0,
          words: 0,
          missed: 0,
          acc: 100,
        },
      ],
      stats: { kills: 0, categories: {}, patterns: {}, recent: [] },
    });
    expect(lastPrivate()).toEqual({
      look: { c: 0, s: 0 },
      roundNumber: 2,
      round: null,
      last: null,
      best: null,
    });
    expect(privateCount(bia.participantId)).toBe(biaPrivates);
    // Keys after the reset need a new round.
    await expect(
      send(TYPESHOT_COMMANDS.keysTyped, { keys: [{ key: 'a', at: 0 }] }),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    expect(recorded.states.length).toBeGreaterThan(1);
  });

  it('reconnection after a round keeps look, key log and best', async () => {
    const { typeshot, playPerfectRound, lastPrivate, privateCount } = await running();
    const { keys, summary } = await playPerfectRound();
    const before = lastPrivate();
    await typeshot.participantDisconnected?.(ana.participantId);
    await typeshot.participantReconnected?.(ana);
    expect(lastPrivate()).toEqual(before);
    expect(lastPrivate()).toMatchObject({ look: { c: 0, s: 0 }, round: { keys }, best: summary });
    expect(privateCount()).toBeGreaterThan(1);
  });

  it('instances share neither looks, rounds nor statistics', async () => {
    const first = await running();
    const second = await running({ participants: [caio] });
    await first.playPerfectRound();
    expect(second.lastPrivate(caio.participantId).look).toEqual({ c: 0, s: 0 });
    await second.elapse(TICK_MS);
    expect(second.lastPublic().stats.kills).toBe(0);
    expect(second.recorded.events).toEqual([]);
  });
});
