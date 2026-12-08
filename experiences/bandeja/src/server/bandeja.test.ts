import type { ExperienceCommand, ParticipantInfo } from '@vuoo/experience-sdk';
import { createTestContext } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import {
  BANDEJA_COMMANDS,
  BANDEJA_EVENTS,
  ballLostPayloadSchema,
  matchDiscardedPayloadSchema,
  matchFinishedPayloadSchema,
  matchStartedPayloadSchema,
  targetScoredPayloadSchema,
  type BandejaConfiguration,
  type BandejaPrivateState,
  type BandejaPublicState,
} from '../contracts.js';
import { COUNTDOWN_TICKS, RESULTS_TICKS, RESUME_TICKS } from '../rules/match.js';
import { BAR_MIN } from '../rules/physics.js';
import { createBandeja } from './bandeja.js';

const FRAME_MS = 1000 / 60;
const ana = { participantId: 'p-ana', nickname: 'Ana' };
const bruno = { participantId: 'p-bruno', nickname: 'Bruno' };
const host = { role: 'host' } as const;

/** Two targets straight above the centre, where every ball appears: lifting the bar level scores both. */
const stacked = {
  holeRadius: 30,
  holes: [
    [500, 400],
    [500, 700],
    [200, 550],
  ] as [number, number][],
  targets: [0, 1],
};

const schemas: Record<string, { parse: (value: unknown) => unknown }> = {
  [BANDEJA_EVENTS.matchStarted]: matchStartedPayloadSchema,
  [BANDEJA_EVENTS.targetScored]: targetScoredPayloadSchema,
  [BANDEJA_EVENTS.ballLost]: ballLostPayloadSchema,
  [BANDEJA_EVENTS.matchFinished]: matchFinishedPayloadSchema,
  [BANDEJA_EVENTS.matchDiscarded]: matchDiscardedPayloadSchema,
};

const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

async function running(
  options: {
    participants?: ParticipantInfo[];
    configuration?: Partial<BandejaConfiguration>;
  } = {},
) {
  let time = 0;
  let clockFails = false;
  let tickFn: (() => void) | undefined;
  const loop = { running: false, starts: 0 };
  const experience = createBandeja({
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
  const configuration: BandejaConfiguration = {
    panelPreset: 'custom',
    panel: stacked,
    obstacles: false,
    durationSec: 90,
    speed: 1,
    openSides: false,
    ...options.configuration,
  };
  const { context, recorded } = createTestContext({
    configuration,
    participants: options.participants ?? [ana, bruno],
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
  const lift = async (level: number) => {
    await send(BANDEJA_COMMANDS.endSet, { level, seq: ++counter }, as(ana));
    await send(BANDEJA_COMMANDS.endSet, { level, seq: ++counter }, as(bruno));
  };
  /** Runs `count` loop ticks, one frame of the fake clock each, letting each publication settle. */
  async function frames(count: number) {
    for (let i = 0; i < count; i += 1) {
      time += FRAME_MS;
      tickFn?.();
      await flush();
    }
  }
  const lastPublic = () => recorded.states.at(-1) as BandejaPublicState;
  const privates = (who: ParticipantInfo) =>
    (recorded.participantStates.get(who.participantId) ?? []) as BandejaPrivateState[];
  const lastPrivate = (who: ParticipantInfo) => privates(who).at(-1);
  /** Frames until the predicate holds on the last public state (at most two minutes). */
  async function until(done: (state: BandejaPublicState) => boolean) {
    for (let i = 0; i < 120 * 60 && !done(lastPublic()); i += 1) await frames(1);
    expect(done(lastPublic())).toBe(true);
  }
  const eventsOf = (type: string) =>
    recorded.events.filter((event) => event.type === type).map((event) => event.payload);
  return {
    experience,
    recorded,
    send,
    as,
    lift,
    frames,
    until,
    lastPublic,
    privates,
    lastPrivate,
    eventsOf,
    loop,
    failClock: () => {
      clockFails = true;
    },
  };
}

describe('Bandeja server: lobby', () => {
  it('publishes the lobby when the room opens: the seats, the bar at the bottom and no ball', async () => {
    const game = await running();
    expect(game.lastPublic()).toMatchObject({
      phase: 'lobby',
      matchId: 0,
      seats: {
        left: { participantId: 'p-ana', nickname: 'Ana', online: true, ready: false },
        right: { participantId: 'p-bruno', nickname: 'Bruno', online: true, ready: false },
      },
      bar: { left: BAR_MIN, right: BAR_MIN, atLimit: false },
      ball: null,
      targetsTotal: 2,
      remainingMs: 90_000,
      leaderboard: [],
    });
    expect(game.lastPrivate(ana)).toEqual({
      side: 'left',
      phase: 'lobby',
      matchId: 0,
      ready: false,
    });
    expect(game.lastPrivate(bruno)).toMatchObject({ side: 'right' });
    expect(game.loop.running).toBe(false);
  });

  it('seats a player who joins after the room opened, and publishes it', async () => {
    const game = await running({ participants: [ana] });
    expect(game.lastPublic().seats.right).toBeNull();
    await game.experience.participantJoined?.(bruno);
    expect(game.lastPublic().seats.right?.nickname).toBe('Bruno');
  });

  it('shows Ready, waits for the host with both ready, and starts the countdown and the loop on Start match', async () => {
    const game = await running();
    await game.send(BANDEJA_COMMANDS.readySet, { ready: true }, game.as(ana));
    expect(game.lastPublic().seats.left?.ready).toBe(true);
    expect(game.lastPrivate(ana)?.ready).toBe(true);
    await game.send(BANDEJA_COMMANDS.readySet, { ready: true }, game.as(bruno));
    expect(game.lastPublic()).toMatchObject({ phase: 'lobby' });
    expect(game.loop.running).toBe(false);
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    expect(game.eventsOf(BANDEJA_EVENTS.matchStarted)).toEqual([
      { matchId: 1, left: 'p-ana', right: 'p-bruno' },
    ]);
    expect(game.lastPublic()).toMatchObject({ phase: 'countdown', matchId: 1 });
    expect(game.loop.running).toBe(true);
  });

  it('starts from the host action, and refuses what does not apply now', async () => {
    const alone = await running({ participants: [ana] });
    await expect(alone.send(BANDEJA_COMMANDS.matchStart, {})).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await expect(alone.send(BANDEJA_COMMANDS.matchEnd, {})).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await expect(
      alone.send(BANDEJA_COMMANDS.endSet, { level: 10, seq: 1 }, alone.as(ana)),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });

    const game = await running();
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    expect(game.lastPublic().phase).toBe('countdown');
    await expect(
      game.send(BANDEJA_COMMANDS.readySet, { ready: true }, game.as(ana)),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
  });
});

describe('Bandeja server: stages', () => {
  it('moves the room through the presets from the host actions, from the room preset', async () => {
    const game = await running({ configuration: { panelPreset: 'stroll', panel: null } });
    expect(game.lastPublic()).toMatchObject({ panel: 'stroll', targetsTotal: 5 });
    await game.send(BANDEJA_COMMANDS.panelNext, {});
    expect(game.lastPublic()).toMatchObject({ panel: 'zigzag', targetsTotal: 7 });
    await game.send(BANDEJA_COMMANDS.panelPrevious, {});
    await game.send(BANDEJA_COMMANDS.panelPrevious, {});
    expect(game.lastPublic().panel).toBe('warmup');
    await expect(game.send(BANDEJA_COMMANDS.panelPrevious, {})).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await expect(game.send(BANDEJA_COMMANDS.panelNext, {})).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('has the custom panel only in a custom room', async () => {
    const game = await running();
    expect(game.lastPublic().panel).toBe('custom');
    await expect(game.send(BANDEJA_COMMANDS.panelNext, {})).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });
});

describe('Bandeja server: a match', () => {
  it('plays a whole match: countdown, both targets, results and back to the lobby', async () => {
    const game = await running();
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await game.lift(1000);
    await game.frames(COUNTDOWN_TICKS);
    expect(game.lastPublic()).toMatchObject({ phase: 'playing', ball: { x: 500 } });

    await game.until((state) => state.phase === 'results');
    expect(game.eventsOf(BANDEJA_EVENTS.targetScored)).toMatchObject([
      { matchId: 1, target: 0, hole: 0 },
      { matchId: 1, target: 1, hole: 1 },
    ]);
    const [finished] = game.eventsOf(BANDEJA_EVENTS.matchFinished);
    expect(finished).toMatchObject({ matchId: 1, score: 2, targetsTotal: 2, completed: true });
    expect(game.lastPublic()).toMatchObject({
      phase: 'results',
      score: 2,
      result: finished,
      leaderboard: [{ pair: 1, left: 'Ana', right: 'Bruno', score: 2, completed: true }],
    });

    await game.frames(RESULTS_TICKS);
    expect(game.lastPublic()).toMatchObject({ phase: 'lobby', result: null, ball: null });
    expect(game.loop.running).toBe(false);
    expect(game.lastPrivate(ana)).toMatchObject({ phase: 'lobby', ready: false });
  });

  it('publishes about 30 states per second while playing, with the bar moving', async () => {
    const game = await running();
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await game.frames(COUNTDOWN_TICKS);
    await game.lift(300);
    const before = game.recorded.states.length;
    await game.frames(60);
    const published = game.recorded.states.length - before;
    expect(published).toBeGreaterThanOrEqual(29);
    expect(published).toBeLessThanOrEqual(31);
    expect(game.lastPublic().bar.left).toBeGreaterThan(BAR_MIN);
    expect(game.lastPublic().remainingMs).toBeLessThan(90_000);
  });

  it('sends a phone its private state only when it changes', async () => {
    const game = await running();
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await game.frames(COUNTDOWN_TICKS + 60);
    expect(game.privates(ana).map((state) => state.phase)).toEqual([
      'lobby',
      'countdown',
      'playing',
    ]);
  });

  it('brings the ball back under the scored hole, an ordinary ball since that hole is closed', async () => {
    const game = await running();
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await game.lift(1000);
    await game.frames(COUNTDOWN_TICKS);
    await game.until((state) => state.score === 1);
    expect(game.lastPublic().ball).toMatchObject({ x: 500, graceEndTick: null });
  });

  it('tells the screens to lower the bar after a lost ball', async () => {
    const game = await running({
      configuration: {
        panel: {
          holeRadius: 30,
          holes: [
            [500, 400],
            [800, 700],
          ],
          targets: [1],
        },
      },
    });
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await game.lift(1000);
    await game.frames(COUNTDOWN_TICKS);
    await game.until((state) => state.lowerBar);
    expect(game.eventsOf(BANDEJA_EVENTS.ballLost)).toMatchObject([{ cause: 'hole', hole: 0 }]);
    expect(game.lastPublic()).toMatchObject({ ball: null, lostHole: 0 });
  });
});

describe('Bandeja server: presence', () => {
  it('pauses when a player drops and resumes after the resume countdown', async () => {
    const game = await running();
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await game.frames(COUNTDOWN_TICKS + 30);
    await game.experience.participantDisconnected?.('p-bruno');
    expect(game.lastPublic()).toMatchObject({
      phase: 'paused',
      phaseEndTick: null,
      seats: { right: { online: false } },
    });
    const remaining = game.lastPublic().remainingMs;
    await game.frames(120);
    expect(game.lastPublic().remainingMs).toBe(remaining);

    await game.experience.participantReconnected?.(bruno);
    expect(game.lastPublic().phaseEndTick).not.toBeNull();
    await game.frames(RESUME_TICKS + 30);
    expect(game.lastPublic().phase).toBe('playing');
    expect(game.lastPublic().remainingMs).toBeLessThan(remaining);
  });

  it('discards the match when a player leaves, and forgets their nickname in the leaderboard', async () => {
    const game = await running({ configuration: { durationSec: 30 } });
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await game.until((state) => state.phase === 'results');
    await game.frames(RESULTS_TICKS);
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await game.experience.participantLeft?.('p-ana');
    expect(game.eventsOf(BANDEJA_EVENTS.matchDiscarded)).toEqual([{ matchId: 2, reason: 'left' }]);
    expect(game.lastPublic()).toMatchObject({
      phase: 'lobby',
      seats: { left: null },
      leaderboard: [{ pair: 1, left: '', right: '' }],
    });
    expect(game.loop.running).toBe(false);
  });

  it('discards the match from the host action and stops the loop', async () => {
    const game = await running();
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await game.frames(COUNTDOWN_TICKS + 10);
    await game.send(BANDEJA_COMMANDS.matchEnd, {});
    expect(game.eventsOf(BANDEJA_EVENTS.matchDiscarded)).toEqual([{ matchId: 1, reason: 'host' }]);
    expect(game.lastPublic().phase).toBe('lobby');
    await game.frames(1);
    expect(game.loop.running).toBe(false);
  });
});

describe('Bandeja server: lifecycle and contracts', () => {
  it('emits only payloads that match their schemas', async () => {
    const game = await running({ configuration: { durationSec: 30 } });
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await game.lift(1000);
    await game.until((state) => state.phase === 'results');
    await game.frames(RESULTS_TICKS);
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    await game.send(BANDEJA_COMMANDS.matchEnd, {});
    const types = new Set(game.recorded.events.map((event) => event.type));
    expect(types).toEqual(
      new Set([
        BANDEJA_EVENTS.matchStarted,
        BANDEJA_EVENTS.targetScored,
        BANDEJA_EVENTS.matchFinished,
        BANDEJA_EVENTS.matchDiscarded,
      ]),
    );
    for (const event of game.recorded.events) {
      expect(() => schemas[event.type]?.parse(event.payload)).not.toThrow();
    }
  });

  it('stops the loop on stop and dispose, and when the clock fails', async () => {
    const game = await running();
    await game.send(BANDEJA_COMMANDS.matchStart, {});
    expect(game.loop.running).toBe(true);
    await game.experience.stop();
    expect(game.loop.running).toBe(false);
    await game.experience.dispose();
    await game.experience.dispose();

    const failing = await running();
    await failing.send(BANDEJA_COMMANDS.matchStart, {});
    failing.failClock();
    await failing.frames(1);
    expect(failing.loop.running).toBe(false);
  });

  it('refuses commands before it starts and unknown commands', async () => {
    const experience = createBandeja();
    await expect(
      experience.handleCommand({
        type: BANDEJA_COMMANDS.matchStart,
        commandId: 'c-1',
        actor: host,
        payload: {},
      }),
    ).rejects.toMatchObject({ code: 'EXPERIENCE_NOT_READY' });
    const game = await running();
    await expect(game.send('bandeja.unknown', {})).rejects.toMatchObject({
      code: 'INVALID_COMMAND',
    });
  });
});
