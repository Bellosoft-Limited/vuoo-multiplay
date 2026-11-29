import type { ExperienceCommand, ParticipantInfo } from '@vuoo/experience-sdk';
import { createTestContext } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import {
  BUTTONS,
  momentPayloadSchema,
  stacklesPrivateStateSchema,
  stacklesPublicStateSchema,
  STACKLES_EVENTS,
  type StacklesConfiguration,
} from '../contracts.js';
import { createStackles } from './stackles.js';

const FRAME_MS = 1000 / 60;
const ana = { participantId: 'p-ana', nickname: 'Ana' };
const bia = { participantId: 'p-bia', nickname: 'Bia' };
const cai = { participantId: 'p-cai', nickname: 'Cai' };
const host = { role: 'host' } as const;

async function running(
  options: { participants?: ParticipantInfo[]; configuration?: StacklesConfiguration } = {},
) {
  let time = 0;
  let tickFn: (() => void) | undefined;
  const loop = { running: false };
  const experience = createStackles({
    now: () => time,
    scheduler: {
      every(_ms, run) {
        tickFn = run;
        loop.running = true;
        return () => {
          loop.running = false;
          tickFn = undefined;
        };
      },
    },
  });
  const { context, recorded } = createTestContext({
    configuration: options.configuration ?? ({ playersOnStage: 8 } satisfies StacklesConfiguration),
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
  const press = (who: ParticipantInfo, buttons: number) =>
    send('stackles.input.set', { buttons, seq: ++counter }, as(who));
  /** Runs `count` loop ticks, one frame of the fake clock each, and lets published promises settle. */
  async function frames(count: number) {
    for (let i = 0; i < count; i += 1) {
      time += FRAME_MS;
      tickFn?.();
    }
    await Promise.resolve();
    await Promise.resolve();
  }
  const lastPublic = () => stacklesPublicStateSchema.parse(recorded.states.at(-1));
  const body = (n: number) => lastPublic().bodies.find((candidate) => candidate.id === n);
  return {
    experience,
    recorded,
    send,
    as,
    press,
    frames,
    lastPublic,
    body,
    loop,
    jumpClockTo: (ms: number) => {
      time = ms;
    },
  };
}

describe('level start', () => {
  it('creates a body per player on stage, publishes the playing state and starts the loop', async () => {
    const game = await running();
    expect(game.loop.running).toBe(false);
    await game.send('stackles.level.start', {});
    expect(game.loop.running).toBe(true);
    const state = game.lastPublic();
    expect(state.phase).toBe('playing');
    expect(state.level).toBe(1);
    expect(state.bodies.filter((b) => b.id <= 8).map((b) => b.id)).toEqual([1, 2]);
    expect(state.bodies.some((b) => b.id >= 100)).toBe(true);
    expect(game.recorded.events.at(-1)?.type).toBe(STACKLES_EVENTS.levelStarted);
  });

  it('refuses a start while a level is in progress or with nobody on stage', async () => {
    const game = await running();
    await game.send('stackles.level.start', {});
    await expect(game.send('stackles.level.start', {})).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    expect(game.lastPublic().level).toBe(1);
    const empty = await running({ participants: [] });
    await expect(empty.send('stackles.level.start', {})).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    expect(empty.loop.running).toBe(false);
  });

  it('gives each participant a private identity', async () => {
    const game = await running();
    const own = stacklesPrivateStateSchema.parse(
      game.recorded.participantStates.get('p-bia')?.at(-1),
    );
    expect(own).toEqual({ n: 2 });
  });
});

describe('the loop', () => {
  it('moves a player from button intentions only', async () => {
    const game = await running({ participants: [ana] });
    await game.send('stackles.level.start', {});
    await game.frames(30);
    const before = game.body(1)?.x ?? 0;
    await game.press(ana, BUTTONS.right);
    await game.frames(60);
    expect((game.body(1)?.x ?? 0) - before).toBeGreaterThan(16 * 2);
    expect(Number.isInteger(game.body(1)?.x)).toBe(true);
    expect(game.body(1)?.d).toBe(1);
  });

  it('ignores a late packet with an older sequence number', async () => {
    const game = await running({ participants: [ana] });
    await game.send('stackles.level.start', {});
    await game.send('stackles.input.set', { buttons: BUTTONS.right, seq: 10 }, game.as(ana));
    await game.send('stackles.input.set', { buttons: 0, seq: 3 }, game.as(ana));
    await game.frames(10);
    expect(game.body(1)?.d).toBe(1);
  });

  it('publishes state at about 20 Hz', async () => {
    const game = await running({ participants: [ana] });
    await game.send('stackles.level.start', {});
    const before = game.recorded.states.length;
    await game.frames(60);
    const published = game.recorded.states.length - before;
    expect(published).toBeGreaterThanOrEqual(19);
    expect(published).toBeLessThanOrEqual(21);
  });

  it('catches up at most a few steps after a stall', async () => {
    const game = await running({ participants: [ana] });
    await game.send('stackles.level.start', {});
    await game.frames(3);
    const before = game.lastPublic().tick;
    game.jumpClockTo(10_000);
    await game.frames(1);
    await game.frames(3);
    expect(game.lastPublic().tick - before).toBeLessThanOrEqual(12);
  });

  it('emits one-off moments that match the contract', async () => {
    const game = await running({ participants: [ana] });
    await game.send('stackles.level.start', {});
    await game.press(ana, BUTTONS.right | BUTTONS.jump);
    await game.frames(600);
    const moments = game.recorded.events.filter((event) => event.type === STACKLES_EVENTS.moment);
    for (const moment of moments) {
      expect(momentPayloadSchema.safeParse(moment.payload).success).toBe(true);
    }
  });

  it('turns an idle player into a ghost and brings them back on input', async () => {
    const game = await running({ participants: [ana, bia] });
    await game.send('stackles.level.start', {});
    await game.frames(45 * 60 + 120);
    expect(game.body(1)?.gh).toBe(true);
    await game.press(ana, BUTTONS.right);
    await game.frames(5);
    expect(game.body(1)?.gh).toBe(false);
  });
});

describe('participants', () => {
  it('queues participants beyond the stage and promotes the longest-waiting one when a slot frees up', async () => {
    const game = await running({
      participants: [ana, bia, cai],
      configuration: { playersOnStage: 2 },
    });
    await game.send('stackles.level.start', {});
    expect(game.lastPublic().players).toEqual([
      { id: 'p-ana', n: 1, on: true },
      { id: 'p-bia', n: 2, on: true },
      { id: 'p-cai', n: 0, on: true },
    ]);
    expect(game.body(3)).toBeUndefined();
    await game.experience.participantLeft?.('p-ana');
    expect(game.lastPublic().players.find((p) => p.id === 'p-cai')?.n).toBe(1);
    expect(game.body(1)).toBeDefined();
    const own = stacklesPrivateStateSchema.parse(
      game.recorded.participantStates.get('p-cai')?.at(-1),
    );
    expect(own.n).toBe(1);
  });

  it('turns a disconnected player into a ghost and restores them on reconnect', async () => {
    const game = await running();
    await game.send('stackles.level.start', {});
    await game.experience.participantDisconnected?.('p-bia');
    expect(game.body(2)?.gh).toBe(true);
    expect(game.lastPublic().players.find((p) => p.id === 'p-bia')?.on).toBe(false);
    await game.experience.participantReconnected?.(bia);
    expect(game.body(2)?.gh).toBe(false);
    expect(game.lastPublic().players.find((p) => p.id === 'p-bia')?.on).toBe(true);
  });

  it('rejects input from someone who is not in the room', async () => {
    const game = await running({ participants: [ana] });
    expect(() =>
      game.send(
        'stackles.input.set',
        { buttons: 1, seq: 1 },
        game.as({ ...ana, participantId: 'p-ghost' }),
      ),
    ).toThrow(expect.objectContaining({ code: 'COMMAND_NOT_ALLOWED' }) as Error);
  });
});

describe('lifecycle', () => {
  it('reset stops the loop and lets the next start replay the level', async () => {
    const game = await running();
    await game.send('stackles.level.start', {});
    await game.send('stackles.level.reset', {});
    expect(game.loop.running).toBe(false);
    expect(game.lastPublic().phase).toBe('lobby');
    await game.send('stackles.level.start', {});
    expect(game.lastPublic().level).toBe(1);
  });

  it('stop and dispose clear the loop and are idempotent', async () => {
    const game = await running();
    await game.send('stackles.level.start', {});
    await game.experience.stop();
    expect(game.loop.running).toBe(false);
    await game.experience.stop();
    await game.experience.dispose();
    await game.experience.dispose();
    expect(game.loop.running).toBe(false);
  });
});
