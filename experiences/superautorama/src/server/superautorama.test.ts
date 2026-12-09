import type { ExperienceCommand, ParticipantInfo } from '@vuoo/experience-sdk';
import { createTestContext } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import {
  bananaResolvedPayloadSchema,
  carDeslottedPayloadSchema,
  carEliminatedPayloadSchema,
  cupFinishedPayloadSchema,
  lapCompletedPayloadSchema,
  powerUpAwardedPayloadSchema,
  powerUpUsedPayloadSchema,
  raceAbortedPayloadSchema,
  raceFinishedPayloadSchema,
  raceStartedPayloadSchema,
  SUPERAUTORAMA_COMMANDS,
  SUPERAUTORAMA_EVENTS,
  THROTTLE_MAX,
  type SuperautoramaConfiguration,
  type SuperautoramaPrivateState,
  type SuperautoramaPublicState,
} from '../contracts.js';
import {
  COUNTDOWN_TICKS,
  DISCONNECT_GRACE_TICKS,
  PODIUM_TICKS,
  RESULTS_TICKS,
} from '../rules/race.js';
import { createSuperautorama } from './superautorama.js';

const FRAME_MS = 1000 / 60;
const ana = { participantId: 'p-ana', nickname: 'Ana' };
const bia = { participantId: 'p-bia', nickname: 'Bia' };
const cai = { participantId: 'p-cai', nickname: 'Cai' };
const host = { role: 'host' } as const;

/** A circle of radius 300 as a custom track: at difficulty 2, level 5 is safe everywhere, full throttle flies off. */
function circleTrack(radius = 300) {
  const points: [number, number][] = [];
  for (let i = 0; i < 24; i += 1) {
    const angle = (i / 24) * 2 * Math.PI;
    points.push([
      Math.round(800 + radius * Math.cos(angle)),
      Math.round(450 + radius * Math.sin(angle)),
    ]);
  }
  return { points };
}
const SAFE = 20;
const SLOWER = 16;

const schemas: Record<string, { parse: (value: unknown) => unknown }> = {
  [SUPERAUTORAMA_EVENTS.raceStarted]: raceStartedPayloadSchema,
  [SUPERAUTORAMA_EVENTS.carDeslotted]: carDeslottedPayloadSchema,
  [SUPERAUTORAMA_EVENTS.lapCompleted]: lapCompletedPayloadSchema,
  [SUPERAUTORAMA_EVENTS.raceFinished]: raceFinishedPayloadSchema,
  [SUPERAUTORAMA_EVENTS.raceAborted]: raceAbortedPayloadSchema,
  [SUPERAUTORAMA_EVENTS.powerUpAwarded]: powerUpAwardedPayloadSchema,
  [SUPERAUTORAMA_EVENTS.powerUpUsed]: powerUpUsedPayloadSchema,
  [SUPERAUTORAMA_EVENTS.bananaResolved]: bananaResolvedPayloadSchema,
  [SUPERAUTORAMA_EVENTS.carEliminated]: carEliminatedPayloadSchema,
  [SUPERAUTORAMA_EVENTS.cupFinished]: cupFinishedPayloadSchema,
};

const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

async function running(
  options: {
    participants?: ParticipantInfo[];
    configuration?: Partial<SuperautoramaConfiguration>;
  } = {},
) {
  let time = 0;
  let clockFails = false;
  let tickFn: (() => void) | undefined;
  const loop = { running: false, starts: 0 };
  const experience = createSuperautorama({
    seed: () => 1,
    now: () => {
      if (clockFails) throw new Error('clock failure');
      return time;
    },
    scheduler: {
      every(_ms, run) {
        tickFn = run;
        loop.running = true;
        loop.starts += 1;
        return () => {
          loop.running = false;
          tickFn = undefined;
        };
      },
    },
  });
  const configuration: SuperautoramaConfiguration = {
    trackPreset: 'custom',
    track: circleTrack(),
    lanes: 5,
    laps: 1,
    difficulty: 2,
    deslotPenaltyMs: 1000,
    throttleMode: 'analog',
    finish: 'first',
    graceMs: 2000,
    powerUps: false,
    mode: 'laps',
    ...options.configuration,
  };
  const { context, recorded } = createTestContext({
    configuration,
    participants: options.participants ?? [ana, bia],
  });
  await experience.initialize(context);
  await experience.start();
  let counter = 0;
  const send = (type: string, payload: unknown, actor: ExperienceCommand['actor'] = host) =>
    experience.handleCommand({ type, commandId: `c-${String(++counter)}`, actor, payload });
  const as = (who: ParticipantInfo): ExperienceCommand['actor'] => ({
    role: 'participant',
    participantId: who.participantId,
  });
  const throttle = (who: ParticipantInfo, level: number) =>
    send(SUPERAUTORAMA_COMMANDS.throttleSet, { level, seq: ++counter }, as(who));
  /** Runs `count` loop ticks, one frame of the fake clock each, letting each publication settle. */
  async function frames(count: number) {
    for (let i = 0; i < count; i += 1) {
      time += FRAME_MS;
      tickFn?.();
      await flush();
    }
  }
  const lastPublic = () => recorded.states.at(-1) as SuperautoramaPublicState;
  const lastPrivate = (who: ParticipantInfo) =>
    recorded.participantStates.get(who.participantId)?.at(-1) as
      SuperautoramaPrivateState | undefined;
  /** Frames until the predicate holds on the last public state (at most a minute). */
  async function until(done: (state: SuperautoramaPublicState) => boolean) {
    for (let i = 0; i < 60 * 60 && !done(lastPublic()); i += 1) await frames(1);
    expect(done(lastPublic())).toBe(true);
  }
  const eventsOf = (type: string) =>
    recorded.events.filter((event) => event.type === type).map((event) => event.payload);
  return {
    experience,
    recorded,
    send,
    as,
    throttle,
    frames,
    until,
    lastPublic,
    lastPrivate,
    eventsOf,
    loop,
    stall: (ms: number) => {
      time += ms;
    },
    failClock: () => {
      clockFails = true;
    },
  };
}

describe('lobby', () => {
  it('publishes the lanes and a private state per phone, with the loop idle', async () => {
    const game = await running();
    expect(game.loop.running).toBe(false);
    expect(game.lastPublic()).toMatchObject({
      phase: 'lobby',
      raceId: 0,
      laps: 1,
      seats: [
        { participantId: 'p-ana', nickname: 'Ana', lane: 0, online: true },
        { participantId: 'p-bia', nickname: 'Bia', lane: 1, online: true },
      ],
      waiting: [],
      cars: [],
      bananas: [],
      results: null,
      bestLaps: [],
      cup: null,
    });
    expect(game.lastPrivate(bia)).toEqual({
      phase: 'lobby',
      raceId: 0,
      lane: 1,
      waitingPosition: null,
      inRace: false,
      lap: 0,
      laps: 1,
      position: null,
      status: null,
      penaltyTicks: 0,
      offCause: null,
      outLap: null,
      powerUp: null,
      shieldTicks: 0,
      boostTicks: 0,
      result: null,
      cup: null,
    });
  });

  it('queues players beyond the lanes and seats the longest-waiting one when a lane frees', async () => {
    const game = await running({ configuration: { lanes: 1 } });
    await game.experience.participantJoined?.(cai);
    expect(game.lastPublic().waiting.map((entry) => entry.nickname)).toEqual(['Bia', 'Cai']);
    expect(game.lastPrivate(cai)).toMatchObject({ lane: null, waitingPosition: 2 });
    await game.experience.participantLeft?.('p-ana');
    expect(game.lastPublic().seats).toEqual([
      { participantId: 'p-bia', nickname: 'Bia', lane: 0, online: true },
    ]);
    expect(game.lastPrivate(bia)).toMatchObject({ lane: 0, waitingPosition: null });
    expect(game.lastPrivate(cai)).toMatchObject({ lane: null, waitingPosition: 1 });
    expect(JSON.stringify(game.lastPublic())).not.toMatch(/p-ana|Ana/);
  });

  it('keeps the lane across a disconnection and only publishes private states that changed', async () => {
    const game = await running();
    const sent = () => game.recorded.participantStates.get('p-ana')?.length ?? 0;
    const before = sent();
    await game.experience.participantDisconnected?.('p-ana');
    expect(game.lastPublic().seats[0]).toMatchObject({ lane: 0, online: false });
    await game.experience.participantReconnected?.(ana);
    expect(game.lastPublic().seats[0]).toMatchObject({ lane: 0, online: true });
    expect(sent()).toBe(before);
    expect(game.lastPrivate(ana)).toMatchObject({ lane: 0 });
  });
});

describe('race start', () => {
  it('emits race.started, publishes the countdown and starts the loop', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    expect(game.loop.running).toBe(true);
    expect(game.eventsOf(SUPERAUTORAMA_EVENTS.raceStarted)).toEqual([
      {
        raceId: 1,
        round: null,
        lanes: [
          { participantId: 'p-ana', lane: 0 },
          { participantId: 'p-bia', lane: 1 },
        ],
      },
    ]);
    expect(game.lastPublic()).toMatchObject({
      phase: 'countdown',
      raceId: 1,
      goTick: COUNTDOWN_TICKS,
    });
    expect(game.lastPublic().cars).toHaveLength(2);
    expect(game.lastPrivate(ana)).toMatchObject({
      phase: 'countdown',
      inRace: true,
      status: 'run',
    });
  });

  it('refuses a start while a race is on and with nobody in a lane', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await expect(game.send(SUPERAUTORAMA_COMMANDS.raceStart, {})).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    const empty = await running({ participants: [] });
    await expect(empty.send(SUPERAUTORAMA_COMMANDS.raceStart, {})).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    expect(empty.loop.running).toBe(false);
  });

  it('stores throttle during the countdown and applies it from "go", published at once', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, THROTTLE_MAX);
    await game.frames(COUNTDOWN_TICKS - 1);
    expect(game.lastPublic().phase).toBe('countdown');
    expect(game.lastPublic().cars[0]?.s).toBe(0);
    await game.frames(1);
    expect(game.lastPublic()).toMatchObject({ phase: 'racing', tick: COUNTDOWN_TICKS });
    await game.frames(3);
    expect(game.lastPublic().cars[0]?.v).toBeGreaterThan(0);
    expect(game.lastPublic().cars[1]?.v).toBe(0);
  });
});

describe('the loop', () => {
  it('publishes the state at 20 Hz while a race is on', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    const before = game.recorded.states.length;
    await game.frames(60);
    expect(game.recorded.states.length - before).toBe(20);
    const ticks = game.recorded.states
      .slice(before)
      .map((state) => (state as SuperautoramaPublicState).tick);
    expect(ticks.every((tick, index) => index === 0 || tick > (ticks[index - 1] ?? 0))).toBe(true);
  });

  it('catches up at most a few steps after a stall', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.frames(3);
    const tick = game.lastPublic().tick;
    game.stall(5000);
    await game.frames(1);
    expect(game.lastPublic().tick - tick).toBeLessThanOrEqual(6);
  });
});

describe('the clock', () => {
  it('a clock that goes backwards pauses the race instead of freezing it', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.frames(30);
    const tick = game.lastPublic().tick;
    game.stall(-60_000);
    await game.frames(1);
    await game.frames(9);
    expect(game.lastPublic().tick).toBeGreaterThan(tick);
    expect(game.lastPublic().tick - tick).toBeLessThanOrEqual(10);
  });

  it('a failure inside the loop stops it without throwing out of the timer', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.frames(3);
    game.failClock();
    await expect(game.frames(1)).resolves.toBeUndefined();
    expect(game.loop.running).toBe(false);
  });
});

describe('commands', () => {
  it('in a hold room any press is full throttle', async () => {
    const game = await running({ configuration: { throttleMode: 'hold' } });
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, 4);
    await game.frames(3);
    expect(game.lastPublic().cars[0]?.throttle).toBe(THROTTLE_MAX);
  });

  it('refuses throttle in the lobby and from a player without a car in this race', async () => {
    const game = await running();
    await expect(game.throttle(ana, 8)).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.experience.participantJoined?.(cai);
    await expect(game.throttle(cai, 8)).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    expect(game.lastPrivate(cai)).toMatchObject({ lane: 2, inRace: false, phase: 'countdown' });
  });

  it('ignores an out-of-order throttle silently', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.send(SUPERAUTORAMA_COMMANDS.throttleSet, { level: SAFE, seq: 10 }, game.as(ana));
    await game.send(SUPERAUTORAMA_COMMANDS.throttleSet, { level: 0, seq: 3 }, game.as(ana));
    await game.frames(3);
    expect(game.lastPublic().cars[0]?.throttle).toBe(SAFE);
  });

  it('a disconnect sets the throttle to 0', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, SAFE);
    await game.experience.participantDisconnected?.('p-ana');
    expect(game.lastPublic().cars[0]?.throttle).toBe(0);
    await game.experience.participantReconnected?.(ana);
    // A reloaded phone starts its seq again.
    await game.send(SUPERAUTORAMA_COMMANDS.throttleSet, { level: SAFE, seq: 0 }, game.as(ana));
    await game.frames(3);
    expect(game.lastPublic().cars[0]?.throttle).toBe(SAFE);
  });
});

describe('a full race', () => {
  it('first: laps, results with times, the leaderboard and back to the lobby with the loop idle', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, SAFE);
    await game.throttle(bia, SLOWER);
    await game.until((state) => state.phase === 'results');

    const laps = game.eventsOf(SUPERAUTORAMA_EVENTS.lapCompleted);
    expect(laps).toEqual([
      { raceId: 1, participantId: 'p-ana', lane: 0, lap: 1, lapMs: expect.any(Number) as number },
    ]);
    const [finished] = game.eventsOf(SUPERAUTORAMA_EVENTS.raceFinished);
    const lapMs = (laps[0] as { lapMs: number }).lapMs;
    expect(finished).toEqual({
      raceId: 1,
      results: [
        {
          participantId: 'p-ana',
          lane: 0,
          position: 1,
          raceMs: lapMs,
          bestLapMs: lapMs,
          points: null,
          outLap: null,
        },
        {
          participantId: 'p-bia',
          lane: 1,
          position: 2,
          raceMs: null,
          bestLapMs: null,
          points: null,
          outLap: null,
        },
      ],
    });
    const state = game.lastPublic();
    expect(state.results?.map((row) => [row.nickname, row.position])).toEqual([
      ['Ana', 1],
      ['Bia', 2],
    ]);
    expect(state.cars.map((car) => car.status)).toEqual(['fin', 'dnf']);
    expect(state.bestLaps).toEqual([{ participantId: 'p-ana', nickname: 'Ana', lane: 0, lapMs }]);
    expect(game.lastPrivate(bia)).toMatchObject({
      phase: 'results',
      status: 'dnf',
      result: { position: 2, raceMs: null, bestLapMs: null },
    });

    await game.frames(RESULTS_TICKS);
    expect(game.lastPublic()).toMatchObject({ phase: 'lobby', cars: [], results: null });
    expect(game.lastPublic().bestLaps).toHaveLength(1);
    expect(game.loop.running).toBe(false);
    expect(game.lastPrivate(ana)).toMatchObject({ phase: 'lobby', inRace: false, result: null });
  });

  it('grace: the others have graceMs to finish after the first', async () => {
    const game = await running({ configuration: { finish: 'grace', graceMs: 10_000 } });
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, SAFE);
    await game.throttle(bia, SLOWER);
    await game.until((state) => state.graceEndTick !== null);
    expect(game.lastPublic().phase).toBe('racing');
    await game.until((state) => state.phase === 'results');
    expect(game.lastPublic().results?.every((row) => row.raceMs !== null)).toBe(true);
  });

  it('all: a car whose player left does not hold the race open, and is DNF', async () => {
    const game = await running({ configuration: { finish: 'all' } });
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, SAFE);
    await game.throttle(bia, SLOWER);
    await game.frames(COUNTDOWN_TICKS + 60);
    await game.experience.participantLeft?.('p-bia');
    expect(game.lastPublic().cars[1]).toMatchObject({ participantId: '', status: 'dnf' });
    expect(JSON.stringify(game.lastPublic())).not.toMatch(/p-bia|Bia/);
    await game.until((state) => state.phase === 'results');
    const [finished] = game.eventsOf(SUPERAUTORAMA_EVENTS.raceFinished) as {
      results: { position: number; raceMs: number | null }[];
    }[];
    expect(finished?.results.map((row) => row.raceMs === null)).toEqual([false, true]);
  });

  it('a brief disconnection does not end the race; a long one does', async () => {
    const game = await running({ participants: [ana], configuration: { laps: 3 } });
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, SAFE);
    await game.frames(COUNTDOWN_TICKS + 60);
    await game.experience.participantDisconnected?.('p-ana');
    await game.frames(5 * 60);
    expect(game.lastPublic().phase).toBe('racing');
    await game.experience.participantReconnected?.(ana);
    await game.experience.participantDisconnected?.('p-ana');
    await game.frames(DISCONNECT_GRACE_TICKS - 1);
    expect(game.lastPublic().phase).toBe('racing');
    await game.frames(1);
    expect(game.lastPublic().phase).toBe('results');
    expect(game.lastPublic().results).toMatchObject([{ participantId: 'p-ana', raceMs: null }]);
  });

  it('deslots a car taken too fast into a curve, then puts it back after the penalty', async () => {
    const game = await running({ participants: [ana] });
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, THROTTLE_MAX);
    await game.until((state) => state.cars[0]?.status === 'off');
    const [deslot] = game.eventsOf(SUPERAUTORAMA_EVENTS.carDeslotted);
    expect(deslot).toMatchObject({ raceId: 1, participantId: 'p-ana', lane: 0, lap: 0 });
    expect(game.lastPrivate(ana)).toMatchObject({ status: 'off' });
    expect(game.lastPrivate(ana)?.penaltyTicks).toBeGreaterThan(50);
    await game.until((state) => state.cars[0]?.status === 'run');
    expect(game.lastPublic().cars[0]?.v).toBeLessThan(30);
  });

  it('every emitted event matches its declared schema', async () => {
    const game = await running({ participants: [ana, bia] });
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, THROTTLE_MAX);
    await game.throttle(bia, SAFE);
    await game.until((state) => state.phase === 'results');
    expect(game.recorded.events.length).toBeGreaterThan(2);
    for (const event of game.recorded.events) {
      expect(() => schemas[event.type]?.parse(event.payload), event.type).not.toThrow();
      expect(schemas[event.type], event.type).toBeDefined();
    }
  });
});

describe('elimination', () => {
  it('puts out the last car of each lap until one is left, with every event on its schema', async () => {
    const game = await running({
      participants: [ana, bia, cai],
      configuration: { mode: 'elimination', laps: 20, finish: 'all' },
    });
    expect(game.lastPublic().laps).toBe(2);
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, SAFE);
    await game.throttle(bia, SAFE - 2);
    await game.throttle(cai, SLOWER);
    await game.until((state) => state.phase === 'results');
    expect(game.eventsOf(SUPERAUTORAMA_EVENTS.carEliminated)).toEqual([
      { raceId: 1, participantId: 'p-cai', lane: 2, lap: 1, position: 3 },
      { raceId: 1, participantId: 'p-bia', lane: 1, lap: 2, position: 2 },
    ]);
    expect(game.lastPublic().results?.map((row) => [row.nickname, row.outLap])).toEqual([
      ['Ana', null],
      ['Bia', 2],
      ['Cai', 1],
    ]);
    expect(game.lastPrivate(cai)).toMatchObject({ status: 'out', outLap: 1 });
    for (const event of game.recorded.events) {
      expect(schemas[event.type], event.type).toBeDefined();
      expect(() => schemas[event.type]?.parse(event.payload), event.type).not.toThrow();
    }
  });
});

describe('power-ups', () => {
  it('awards one per lap, spends it on a tap and publishes at once', async () => {
    const game = await running({
      participants: [ana],
      configuration: { powerUps: true, laps: 3 },
    });
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, SAFE);
    await game.until((state) => state.cars[0]?.powerUp != null);
    const [awarded] = game.eventsOf(SUPERAUTORAMA_EVENTS.powerUpAwarded);
    // Alone in the race, Ana is the leader: a shield or a boost, never a banana.
    expect(awarded).toMatchObject({ raceId: 1, participantId: 'p-ana', lane: 0 });
    const kind = game.lastPublic().cars[0]?.powerUp;
    expect(['shield', 'boost']).toContain(kind);
    await game.frames(3);
    expect(game.lastPrivate(ana)?.powerUp).toBe(kind);

    const published = game.recorded.states.length;
    await game.send(SUPERAUTORAMA_COMMANDS.powerUpUse, {}, game.as(ana));
    expect(game.recorded.states.length).toBeGreaterThan(published);
    expect(game.eventsOf(SUPERAUTORAMA_EVENTS.powerUpUsed)).toEqual([
      { raceId: 1, participantId: 'p-ana', lane: 0, powerUp: kind, targetLane: null },
    ]);
    const car = game.lastPublic().cars[0];
    expect(car?.powerUp).toBeNull();
    expect((car?.shieldTicks ?? 0) + (car?.boostTicks ?? 0)).toBeGreaterThan(0);
    // Nothing left to use.
    await expect(
      game.send(SUPERAUTORAMA_COMMANDS.powerUpUse, {}, game.as(ana)),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    for (const event of game.recorded.events) {
      expect(schemas[event.type], event.type).toBeDefined();
      expect(() => schemas[event.type]?.parse(event.payload), event.type).not.toThrow();
    }
  });

  it('refuses the command in a room without power-ups', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.frames(COUNTDOWN_TICKS + 1);
    await expect(
      game.send(SUPERAUTORAMA_COMMANDS.powerUpUse, {}, game.as(ana)),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
  });
});

describe('abort', () => {
  it('goes back to the lobby from the race with no results and stops the loop', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.throttle(ana, SAFE);
    await game.frames(COUNTDOWN_TICKS + 30);
    await game.send(SUPERAUTORAMA_COMMANDS.raceAbort, {});
    expect(game.eventsOf(SUPERAUTORAMA_EVENTS.raceAborted)).toEqual([{ raceId: 1 }]);
    expect(game.lastPublic()).toMatchObject({
      phase: 'lobby',
      cars: [],
      results: null,
      bestLaps: [],
    });
    expect(game.loop.running).toBe(false);
    await game.frames(5);
    expect(game.lastPublic().phase).toBe('lobby');
    // A new race can start at once.
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    expect(game.lastPublic()).toMatchObject({ phase: 'countdown', raceId: 2 });
  });

  it('is refused when there is no race to abort', async () => {
    const game = await running();
    await expect(game.send(SUPERAUTORAMA_COMMANDS.raceAbort, {})).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });
});

describe('lifecycle', () => {
  it('stop and dispose clear the loop and are idempotent', async () => {
    const game = await running();
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    expect(game.loop.running).toBe(true);
    await game.experience.stop();
    expect(game.loop.running).toBe(false);
    await game.experience.stop();
    await game.experience.dispose();
    await game.experience.dispose();
    expect(game.loop.running).toBe(false);
  });

  it('builds the track from a preset too', async () => {
    const game = await running({ configuration: { trackPreset: 'classic', track: undefined } });
    expect(game.lastPublic().phase).toBe('lobby');
  });
});

describe('cup', () => {
  const cupConfiguration: Partial<SuperautoramaConfiguration> = {
    trackPreset: 'cup',
    track: undefined,
    cup: {
      rounds: [
        { name: 'Small', points: circleTrack(300).points },
        { name: 'Large', points: circleTrack(360).points },
        { name: 'Small again', points: circleTrack(300).points },
      ],
    },
  };

  async function raceRound(game: Awaited<ReturnType<typeof running>>) {
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.frames(COUNTDOWN_TICKS);
    await game.throttle(ana, SAFE);
    await game.throttle(bia, SLOWER);
    await game.until((state) => state.phase === 'results');
  }

  it('races the rounds in order, scores them and publishes the standings', async () => {
    const game = await running({ configuration: cupConfiguration });
    expect(game.lastPublic().cup).toMatchObject({ round: 0, rounds: 3, done: 0 });
    await raceRound(game);
    expect(game.eventsOf(SUPERAUTORAMA_EVENTS.raceStarted)).toMatchObject([{ round: 0 }]);
    expect(game.lastPrivate(ana)).toMatchObject({
      result: { position: 1, points: 10 },
      cup: { round: 0, position: 1, points: 10 },
    });
    await game.frames(RESULTS_TICKS);
    expect(game.lastPublic()).toMatchObject({ phase: 'lobby', cup: { round: 1, done: 1 } });
    expect(game.loop.running).toBe(false);
  });

  it('End cup in the first round goes to the podium; outside a cup it is refused', async () => {
    const game = await running({ configuration: cupConfiguration });
    await game.send(SUPERAUTORAMA_COMMANDS.raceStart, {});
    await game.frames(COUNTDOWN_TICKS);
    await game.send(SUPERAUTORAMA_COMMANDS.cupEnd, {});
    expect(game.lastPublic().phase).toBe('podium');
    expect(game.eventsOf(SUPERAUTORAMA_EVENTS.cupFinished)).toMatchObject([
      { rounds: 0, complete: false },
    ]);
    const single = await running();
    await expect(single.send(SUPERAUTORAMA_COMMANDS.cupEnd, {})).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('End cup from the lobby runs the podium on the loop, then a new cup', async () => {
    const game = await running({ configuration: cupConfiguration });
    await raceRound(game);
    await game.frames(RESULTS_TICKS);
    expect(game.loop.running).toBe(false);
    await game.send(SUPERAUTORAMA_COMMANDS.cupEnd, {});
    expect(game.loop.running).toBe(true);
    expect(game.lastPublic().phase).toBe('podium');
    expect(game.eventsOf(SUPERAUTORAMA_EVENTS.cupFinished)).toEqual([
      {
        cupId: 1,
        rounds: 1,
        complete: false,
        standings: [
          { participantId: 'p-ana', lane: 0, position: 1, points: 10 },
          { participantId: 'p-bia', lane: 1, position: 2, points: 8 },
        ],
      },
    ]);
    expect(game.lastPrivate(bia)).toMatchObject({ phase: 'podium', cup: { position: 2 } });
    await game.frames(PODIUM_TICKS);
    expect(game.lastPublic()).toMatchObject({
      phase: 'lobby',
      cup: { cupId: 2, round: 0, done: 0 },
    });
    expect(game.loop.running).toBe(false);
  });
});
