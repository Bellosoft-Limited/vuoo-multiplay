import { describe, expect, it } from 'vitest';

import { PT_BR_REPERTOIRE } from '../content/pt-br-words.js';
import type { TypeshotPrivateState } from '../contracts.js';
import { COUNTDOWN_MS } from '../rules/schedule.js';
import {
  KEY_GAP_MS,
  MAX_BATCH,
  RESUME_MARGIN_MS,
  configurationOf,
  screenFor,
  syncRound,
  takeBatch,
  typeKey,
  type SyncInput,
} from './controller-model.js';

const configuration = configurationOf({ wordsPerGame: 5 });

function privateState(
  round: Partial<NonNullable<TypeshotPrivateState['round']>> | null,
): TypeshotPrivateState {
  return {
    look: { c: 0, s: 0 },
    roundNumber: 1,
    round:
      round === null
        ? null
        : {
            seed: 42,
            startedAt: 1_000_000,
            keys: [],
            accepted: 0,
            dropped: 0,
            finished: false,
            ...round,
          },
    last: null,
    best: null,
  };
}

const input = (overrides: Partial<SyncInput>): SyncInput => ({
  current: null,
  privateState: privateState({}),
  configuration,
  repertoire: PT_BR_REPERTOIRE,
  nowLocal: 10_000,
  nowEpoch: 1_000_000,
  startedHere: true,
  ...overrides,
});

describe('TypeShot phone model', () => {
  it('maps the platform states to screens', () => {
    expect(screenFor('RUNNING')).toBe('playing');
    expect(screenFor('PAUSED')).toBe('paused');
    expect(screenFor('READY')).toBe('waiting');
    expect(screenFor('STOPPED')).toBe('ended');
  });

  it('has no round without the server round', () => {
    expect(syncRound(input({ privateState: privateState(null) })).round).toBeNull();
  });

  it('starts the local clock now for a round this phone started', () => {
    const { round } = syncRound(input({}));
    expect(round?.zero).toBe(10_000);
    expect(round?.schedule.words).toHaveLength(5);
  });

  it('estimates the clock of a resumed round with a safety margin, never before the last key', () => {
    const resumed = syncRound(input({ startedHere: false, nowEpoch: 1_005_000 })).round;
    expect(resumed?.zero).toBe(10_000 - (5_000 - RESUME_MARGIN_MS));
    const withKeys = syncRound(
      input({
        startedHere: false,
        nowEpoch: 1_000_100,
        privateState: privateState({ keys: [['a', 4000]], accepted: 1 }),
      }),
    ).round;
    expect(withKeys?.zero).toBe(10_000 - 4000);
  });

  it('ignores keys during the countdown and spaces keys by the server gap', () => {
    const { round } = syncRound(input({}));
    if (!round) throw new Error('no round');
    typeKey(round, 'a', round.zero + 100);
    expect(round.pending).toHaveLength(0);
    const at = round.zero + COUNTDOWN_MS + 1000;
    typeKey(round, 'a', at);
    typeKey(round, 'b', at);
    expect(round.pending.map((key) => key.at)).toEqual([
      COUNTDOWN_MS + 1000,
      COUNTDOWN_MS + 1000 + KEY_GAP_MS,
    ]);
    typeKey(round, '1', at);
    expect(round.pending).toHaveLength(2);
  });

  it('sends at most one batch of the contract size at a time', () => {
    const { round } = syncRound(input({}));
    if (!round) throw new Error('no round');
    for (let i = 0; i < MAX_BATCH + 4; i++) typeKey(round, 'a', round.zero + COUNTDOWN_MS + 2000);
    expect(takeBatch(round)).toHaveLength(MAX_BATCH);
    expect(round.pending).toHaveLength(4);
  });

  it('rebuilds from the server log when the server dropped keys', () => {
    const first = syncRound(input({})).round;
    if (!first) throw new Error('no round');
    typeKey(first, 'a', first.zero + COUNTDOWN_MS + 3000);
    takeBatch(first);
    const same = syncRound(input({ current: first, privateState: privateState({}) }));
    expect(same.resynced).toBe(false);
    expect(same.round).toBe(first);
    const dropped = syncRound(
      input({ current: first, privateState: privateState({ dropped: 1 }) }),
    );
    expect(dropped.resynced).toBe(true);
    expect(dropped.round?.state.hits).toBe(0);
    expect(dropped.round?.state.misses).toBe(0);
  });

  it('starts over on a new seed', () => {
    const first = syncRound(input({})).round;
    const next = syncRound(input({ current: first, privateState: privateState({ seed: 7 }) }));
    expect(next.round?.seed).toBe(7);
    expect(next.round?.pending).toEqual([]);
  });
});
