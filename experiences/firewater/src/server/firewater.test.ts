import {
  ExperienceError,
  type ExperienceCommand,
  type ParticipantInfo,
} from '@vuoo/experience-sdk';
import { createTestContext } from '@vuoo/experience-sdk/testing';
import type { z } from 'zod';
import { describe, expect, it } from 'vitest';

import {
  BUTTONS,
  doorOpenedPayloadSchema,
  FIREWATER_COMMANDS,
  FIREWATER_EVENTS,
  firewaterPrivateStateSchema,
  firewaterPublicStateSchema,
  gemCollectedPayloadSchema,
  levelClearedPayloadSchema,
  levelFailedPayloadSchema,
  levelStartedPayloadSchema,
  playerDiedPayloadSchema,
  SUBTILE,
  type FirewaterConfiguration,
  type FirewaterPrivateState,
  type FirewaterPublicState,
} from '../contracts.js';
import { COUNTDOWN_STEPS } from '../rules/game.js';
import { validateLevel, type Level } from '../rules/level.js';
import { RESPAWN_STEPS } from '../rules/physics.js';
import { FLOOR_Y, testLevel, type TestLevelOptions } from '../rules/test-support.js';
import { createFirewater } from './firewater.js';

const FRAME_MS = 1000 / 60;
const ana = { participantId: 'p-ana', nickname: 'Ana' };
const bia = { participantId: 'p-bia', nickname: 'Bia' };
const cai = { participantId: 'p-cai', nickname: 'Cai' };

function level(options: TestLevelOptions = {}): Level {
  const built = testLevel(options);
  expect(validateLevel(built)).toEqual([]);
  return built;
}

/** An empty room: nothing happens unless the players walk to their doors. */
const room = () => level();
/**
 * Doors on the spawns: the level clears on the first played step. It breaks one level rule on purpose, each door on
 * its start (`OVERLAP`), so a room cannot be made with it.
 */
function instant(): Level {
  const built = testLevel({ doors: { fire: [2, 15], water: [4, 15] } });
  expect(validateLevel(built).map((issue) => issue.code)).toEqual(['OVERLAP', 'OVERLAP']);
  return built;
}
/** Fire has a lever next to it, one gem to its right and a water pool further on. */
const playground = () =>
  level({
    paint: [{ at: [12, FLOOR_Y], tiles: 'WWW' }],
    gems: [{ element: 'fire', at: [6, 15] }],
    devices: [{ id: 'lever', kind: 'lever', at: [3, 15] }],
  });

const EVENT_SCHEMAS: Record<string, z.ZodType> = {
  [FIREWATER_EVENTS.levelStarted]: levelStartedPayloadSchema,
  [FIREWATER_EVENTS.playerDied]: playerDiedPayloadSchema,
  [FIREWATER_EVENTS.gemCollected]: gemCollectedPayloadSchema,
  [FIREWATER_EVENTS.doorOpened]: doorOpenedPayloadSchema,
  [FIREWATER_EVENTS.levelCleared]: levelClearedPayloadSchema,
  [FIREWATER_EVENTS.levelFailed]: levelFailedPayloadSchema,
};

const flush = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

let commandCount = 0;
const command = (
  type: string,
  actor: ExperienceCommand['actor'],
  payload: unknown = {},
): ExperienceCommand => ({
  type,
  commandId: `c-${String((commandCount += 1))}`,
  actor,
  payload,
});
const host = (type: string) => command(type, { role: 'host' });
/** Play level with `level` chosen in its list, as the room settings and Game controls send it. */
const play = (level: string) =>
  command(FIREWATER_COMMANDS.levelPlay, { role: 'host' }, { choice: level });
/** Hearts or Time with `choice` picked in its list. */
const hearts = (choice: string) =>
  command(FIREWATER_COMMANDS.heartsSet, { role: 'host' }, { choice });
const time = (choice: string) => command(FIREWATER_COMMANDS.timeSet, { role: 'host' }, { choice });
const respawnAt = (choice: string) =>
  command(FIREWATER_COMMANDS.respawnSet, { role: 'host' }, { choice });
const input = (participantId: string, buttons: number, seq: number) =>
  command(FIREWATER_COMMANDS.inputSet, { role: 'participant', participantId }, { buttons, seq });

async function running(
  options: {
    participants?: ParticipantInfo[];
    configuration?: Partial<FirewaterConfiguration>;
    /** The levels the game is built with; `'configuration'` leaves them to the room's levels. */
    levels?: Level[] | 'configuration';
  } = {},
) {
  let time = 0;
  let clockBroken = false;
  let publishingBroken = false;
  let tickFn: (() => void) | undefined;
  const loop = { running: false, timers: 0 };
  const game = createFirewater({
    now: () => {
      if (clockBroken) throw new Error('clock failed');
      return time;
    },
    ...(options.levels === 'configuration'
      ? {}
      : { levels: options.levels ?? [room(), room(), room()] }),
    scheduler: {
      every(_ms, run) {
        tickFn = run;
        loop.running = true;
        loop.timers += 1;
        return () => {
          loop.running = false;
          tickFn = undefined;
        };
      },
    },
  });
  const configuration: FirewaterConfiguration = { ...options.configuration };
  const { context, recorded } = createTestContext({
    configuration,
    participants: options.participants ?? [],
  });
  await game.initialize({
    ...context,
    updateState: (state) =>
      publishingBroken
        ? Promise.reject(new Error('publication failed'))
        : context.updateState(state),
  });
  await game.start();

  /** Runs `steps` simulation steps, one frame at a time, then lets the publications land. */
  async function advance(steps: number) {
    for (let i = 0; i < steps; i += 1) {
      time += FRAME_MS;
      tickFn?.();
    }
    await flush();
  }
  /** One timer tick after a stall of `ms`. */
  async function stall(ms: number) {
    time += ms;
    tickFn?.();
    await flush();
  }
  const state = () => recorded.states.at(-1) as FirewaterPublicState;
  const privateOf = (participantId: string) =>
    recorded.participantStates.get(participantId)?.at(-1) as FirewaterPrivateState | undefined;
  const events = (type: string) => recorded.events.filter((event) => event.type === type);
  const start = async () => {
    await game.handleCommand(host(FIREWATER_COMMANDS.levelStart));
    await advance(COUNTDOWN_STEPS);
    expect(state().phase).toBe('playing');
  };
  const breakClock = () => {
    clockBroken = true;
  };
  const breakPublishing = () => {
    publishingBroken = true;
  };
  return {
    game,
    recorded,
    loop,
    advance,
    stall,
    state,
    privateOf,
    events,
    start,
    breakClock,
    breakPublishing,
  };
}

describe('Fire x Water server: seats', () => {
  it('publishes the seats and each phone its role as participants come, drop and go', async () => {
    const { game, state, privateOf } = await running({ participants: [ana] });
    await game.participantJoined?.(bia);
    await game.participantJoined?.(cai);
    expect(state().roles).toEqual({
      fire: { ...ana, online: true },
      water: { ...bia, online: true },
    });
    expect(privateOf(ana.participantId)?.role).toBe('fire');
    expect(privateOf(bia.participantId)?.role).toBe('water');
    expect(privateOf(cai.participantId)).toMatchObject({ role: null, hearts: 0, alive: false });
    await game.participantDisconnected?.(ana.participantId);
    expect(state().roles.fire).toEqual({ ...ana, online: false });
    await game.participantReconnected?.(ana);
    expect(state().roles.fire).toEqual({ ...ana, online: true });
    // Bia's role goes at once to Cai, who was waiting.
    await game.participantLeft?.(bia.participantId);
    expect(state().roles.water).toEqual({ ...cai, online: true });
    expect(privateOf(cai.participantId)?.role).toBe('water');
  });

  it("opens on the first level with 3 hearts and the level's own time limit", async () => {
    const { state } = await running({ levels: 'configuration' });
    expect(state()).toMatchObject({
      phase: 'lobby',
      levelIndex: 0,
      clockMs: 180_000,
      timeLimitMs: 180_000,
      maxHearts: 3,
      heartsChoice: '3',
      timeChoice: '180',
      characters: { fire: { hearts: 3 }, water: { hearts: 3 } },
    });
  });
});

describe('Fire x Water server: commands', () => {
  it('refuses what the game refuses as COMMAND_NOT_ALLOWED; an ignored late input resolves', async () => {
    const { game } = await running({ participants: [ana, bia, cai] });
    const refused = { code: 'COMMAND_NOT_ALLOWED' };
    await expect(game.handleCommand(input(ana.participantId, 1, 1))).rejects.toMatchObject(refused);
    await expect(game.handleCommand(host(FIREWATER_COMMANDS.levelRestart))).rejects.toMatchObject(
      refused,
    );
    await game.handleCommand(host(FIREWATER_COMMANDS.levelStart));
    await expect(game.handleCommand(input(ana.participantId, 1, 2))).resolves.toBeUndefined();
    await expect(game.handleCommand(input(ana.participantId, 0, 2))).resolves.toBeUndefined();
    await expect(game.handleCommand(input(cai.participantId, 1, 1))).rejects.toMatchObject(refused);
  });

  it('starts a level only from the lobby with both roles seated and online', async () => {
    const { game, state, events, loop } = await running({ participants: [ana] });
    const start = () => game.handleCommand(host(FIREWATER_COMMANDS.levelStart));
    await expect(start()).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    await game.participantJoined?.(bia);
    await game.participantDisconnected?.(bia.participantId);
    await expect(start()).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    await game.participantReconnected?.(bia);
    await start();
    expect(state()).toMatchObject({
      phase: 'countdown',
      attempt: 1,
      countdownEndTick: COUNTDOWN_STEPS,
    });
    expect(loop.running).toBe(true);
    expect(events(FIREWATER_EVENTS.levelStarted)).toEqual([
      { type: FIREWATER_EVENTS.levelStarted, payload: { levelIndex: 0, attempt: 1 } },
    ]);
    await expect(start()).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
  });

  it('plays any level with its host action; a level the room does not have is refused', async () => {
    const { game, state, events } = await running({
      participants: [ana, bia],
      levels: [instant(), instant(), instant()],
    });
    await game.handleCommand(play('3'));
    expect(state()).toMatchObject({ phase: 'countdown', levelIndex: 2, attempt: 1 });
    expect(events(FIREWATER_EVENTS.levelStarted).at(-1)?.payload).toEqual({
      levelIndex: 2,
      attempt: 1,
    });
    await expect(game.handleCommand(play('5'))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('shows the chosen level at once when its lobby opens from another lobby, with nobody seated', async () => {
    const { game, state } = await running({ levels: [instant(), instant(), instant()] });
    expect(state()).toMatchObject({ phase: 'lobby', levelIndex: 0 });
    await game.handleCommand(play('3'));
    expect(state()).toMatchObject({ phase: 'lobby', levelIndex: 2, attempt: 0 });
  });

  it("plays the room's own levels after the built-in ones", async () => {
    const customLevels = [
      { ...instant(), name: 'Mine' },
      { ...playground(), name: 'Yours' },
    ];
    const { game, state, advance, events } = await running({
      participants: [ana, bia],
      levels: 'configuration',
      configuration: { customLevels },
    });
    // Levels 11 and 12 are the room's own; the playground has one lever and one gem.
    await game.handleCommand(play('12'));
    expect(state()).toMatchObject({
      phase: 'countdown',
      levelIndex: 11,
      devices: [false],
      gems: [false],
    });
    await game.handleCommand(play('11'));
    await advance(COUNTDOWN_STEPS + 1);
    expect(events(FIREWATER_EVENTS.levelCleared).at(-1)?.payload).toMatchObject({ levelIndex: 10 });
    await expect(game.handleCommand(play('13'))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('plays the ten built-in levels by default', async () => {
    const { game, state } = await running({ participants: [ana, bia], levels: 'configuration' });
    await game.handleCommand(play('10'));
    expect(state()).toMatchObject({ phase: 'countdown', levelIndex: 9, levelNumber: 10 });
    await expect(game.handleCommand(play('11'))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('sets hearts and time from the lists for the next level set up, showing them in the public state', async () => {
    const { game, state, advance, start } = await running({ participants: [ana, bia] });
    expect(state()).toMatchObject({ heartsChoice: '3', timeChoice: '180' });
    await game.handleCommand(hearts('5'));
    await game.handleCommand(time('60'));
    expect(state()).toMatchObject({ heartsChoice: '5', timeChoice: '60', timeLimitMs: 60_000 });
    await start();
    await advance(COUNTDOWN_STEPS);
    await game.handleCommand(time('300'));
    expect(state()).toMatchObject({ phase: 'playing', timeChoice: '300', timeLimitMs: 60_000 });
    await game.handleCommand(host(FIREWATER_COMMANDS.levelRestart));
    expect(state()).toMatchObject({ timeLimitMs: 300_000, characters: { fire: { hearts: 5 } } });
  });

  it('sets the respawn from its list at once, in any phase, showing it in the public state', async () => {
    const { game, state, advance, start } = await running({ participants: [ana, bia] });
    expect(state()).toMatchObject({ respawnChoice: 'start' });
    await game.handleCommand(respawnAt('safe-spot'));
    expect(state()).toMatchObject({ phase: 'lobby', respawnChoice: 'safe-spot' });
    await start();
    await advance(COUNTDOWN_STEPS);
    await game.handleCommand(respawnAt('start'));
    expect(state()).toMatchObject({ phase: 'playing', respawnChoice: 'start' });
  });

  it('restarts the level from its countdown as a new attempt', async () => {
    const { game, state, advance, events, start } = await running({ participants: [ana, bia] });
    await start();
    await advance(60);
    expect(state()).toMatchObject({ phase: 'playing', clockMs: 179_000 });
    await game.handleCommand(host(FIREWATER_COMMANDS.levelRestart));
    expect(state()).toMatchObject({
      phase: 'countdown',
      attempt: 2,
      clockMs: 180_000,
      countdownEndTick: state().tick + COUNTDOWN_STEPS,
    });
    expect(events(FIREWATER_EVENTS.levelStarted).at(-1)?.payload).toEqual({
      levelIndex: 0,
      attempt: 2,
    });
  });

  it('moves on with Play level after a clear, finishes after the last level and replays it on Restart', async () => {
    const { game, state, advance, events, loop } = await running({
      participants: [ana, bia],
      levels: [instant(), instant(), instant()],
    });
    await game.handleCommand(play('2'));
    await advance(COUNTDOWN_STEPS + 1);
    expect(state()).toMatchObject({
      phase: 'cleared',
      levelIndex: 1,
      outcome: { result: 'cleared', reason: null, timeMs: 17 },
    });
    expect(loop.running).toBe(false);
    expect(events(FIREWATER_EVENTS.levelCleared)).toEqual([
      {
        type: FIREWATER_EVENTS.levelCleared,
        payload: { levelIndex: 1, timeMs: 17, hearts: { fire: 3, water: 3 } },
      },
    ]);
    await game.handleCommand(play('3'));
    expect(state()).toMatchObject({ phase: 'countdown', levelIndex: 2, attempt: 1 });
    await advance(COUNTDOWN_STEPS + 1);
    expect(state()).toMatchObject({
      phase: 'finished',
      levelIndex: 2,
      clears: [
        { levelIndex: 1, timeMs: 17 },
        { levelIndex: 2, timeMs: 17 },
      ],
    });
    await game.handleCommand(host(FIREWATER_COMMANDS.levelRestart));
    expect(state()).toMatchObject({ phase: 'countdown', levelIndex: 2, attempt: 2, outcome: null });
  });
});

describe('Fire x Water server: simulation and publishing', () => {
  it('moves a character from its phone input, applying input sent in the countdown from "go"', async () => {
    const { game, state, advance } = await running({ participants: [ana, bia] });
    await game.handleCommand(host(FIREWATER_COMMANDS.levelStart));
    await game.handleCommand(input(bia.participantId, BUTTONS.right, 1));
    await advance(COUNTDOWN_STEPS);
    const spawn = state().characters.water.x;
    expect(state().phase).toBe('playing');
    await advance(30);
    expect(state().characters.water.x).toBeGreaterThan(spawn + 16);
    expect(state().characters.water.facing).toBe(1);
    await game.handleCommand(input(bia.participantId, BUTTONS.left, 2));
    await advance(30);
    expect(state().characters.water.facing).toBe(-1);
  });

  it('publishes the full state every third step while nothing happens', async () => {
    const { recorded, advance, start } = await running({ participants: [ana, bia] });
    await start();
    const before = recorded.states.length;
    await advance(1);
    await advance(1);
    expect(recorded.states.length).toBe(before);
    await advance(1);
    expect(recorded.states.length).toBe(before + 1);
    await advance(30);
    expect(recorded.states.length).toBe(before + 11);
  });

  it('publishes at once, with its events, on a toggle, a gem, a door opening and a death', async () => {
    const { game, recorded, state, privateOf, advance, start } = await running({
      participants: [ana, bia],
      levels: [playground()],
    });
    await start();
    await advance(1);
    const published = () => recorded.states.length;

    // Fire walks onto the lever beside its start, then pulls it.
    await game.handleCommand(input(ana.participantId, BUTTONS.right, 1));
    for (let i = 0; i < 60 && state().characters.fire.x < 2.5 * SUBTILE; i += 1) await advance(1);
    let count = published();
    await game.handleCommand(input(ana.participantId, BUTTONS.right | BUTTONS.action, 2));
    await advance(1);
    expect(published()).toBe(count + 1);
    expect(state().devices).toEqual([true]);

    await game.handleCommand(input(ana.participantId, BUTTONS.right, 3));
    const seen: string[] = [];
    for (let i = 0; i < 200 && state().characters.fire.alive; i += 1) {
      count = published();
      const emitted = recorded.events.length;
      await advance(1);
      const fresh = recorded.events.slice(emitted).map((event) => event.type);
      if (fresh.length > 0) {
        // Every event goes out with the state of the same step.
        expect(published()).toBe(count + 1);
        seen.push(...fresh);
      }
    }
    expect(seen).toEqual([
      FIREWATER_EVENTS.gemCollected,
      FIREWATER_EVENTS.doorOpened,
      FIREWATER_EVENTS.playerDied,
    ]);
    expect(recorded.events.slice(-3).map((event) => event.payload)).toEqual([
      { element: 'fire', gemIndex: 0, collected: 1, total: 1 },
      { element: 'fire' },
      { element: 'fire', cause: 'water', heartsLeft: 2 },
    ]);
    expect(state()).toMatchObject({
      gems: [true],
      doorsOpen: { fire: true, water: true },
      characters: { fire: { alive: false, respawnSteps: RESPAWN_STEPS, hearts: 2, gems: 1 } },
    });
    expect(privateOf(ana.participantId)).toEqual({
      role: 'fire',
      phase: 'playing',
      hearts: 2,
      gems: { collected: 1, total: 1 },
      alive: false,
      respawnMs: 1500,
      outcome: null,
    });
    await advance(RESPAWN_STEPS);
    expect(state().characters.fire).toMatchObject({ alive: true, respawnSteps: 0 });
  });

  it('publishes states and events that match the wire schemas', async () => {
    const { game, recorded, advance, start } = await running({
      participants: [ana, bia],
      levels: [playground()],
    });
    await game.handleCommand(hearts('1'));
    await start();
    await game.handleCommand(input(ana.participantId, BUTTONS.right | BUTTONS.action, 1));
    await advance(240);
    expect(recorded.events.map((event) => event.type)).toContain(FIREWATER_EVENTS.levelFailed);
    for (const published of recorded.states) {
      expect(firewaterPublicStateSchema.safeParse(published).success).toBe(true);
    }
    for (const states of recorded.participantStates.values()) {
      for (const published of states) {
        expect(firewaterPrivateStateSchema.safeParse(published).success).toBe(true);
      }
    }
    for (const event of recorded.events) {
      expect(EVENT_SCHEMAS[event.type]?.safeParse(event.payload).success, event.type).toBe(true);
    }
  });

  it('catches up at most 5 steps after a stall', async () => {
    const { state, stall, start } = await running({ participants: [ana, bia] });
    await start();
    const tick = state().tick;
    await stall(1000);
    expect(state().tick).toBe(tick + 5);
  });
});

describe('Fire x Water server: phases and presence', () => {
  it('counts down 3 s, then runs the clock to "Time\'s up"', async () => {
    const { game, state, advance, events, loop } = await running({
      participants: [ana, bia],
    });
    await game.handleCommand(time('60'));
    await game.handleCommand(host(FIREWATER_COMMANDS.levelStart));
    await advance(COUNTDOWN_STEPS - 1);
    expect(state().phase).toBe('countdown');
    await advance(1);
    expect(state()).toMatchObject({ phase: 'playing', countdownEndTick: null, clockMs: 60_000 });
    await advance(60 * 60);
    expect(state()).toMatchObject({
      phase: 'failed',
      clockMs: 0,
      outcome: { result: 'failed', reason: 'time', timeMs: 60_000 },
    });
    expect(loop.running).toBe(false);
    expect(events(FIREWATER_EVENTS.levelFailed)).toEqual([
      {
        type: FIREWATER_EVENTS.levelFailed,
        payload: { levelIndex: 0, reason: 'time', timeMs: 60_000 },
      },
    ]);
  });

  it('freezes on a disconnect, waits for the player and resumes with a 3-2-1', async () => {
    const { game, state, advance, loop, privateOf, start } = await running({
      participants: [ana, bia],
    });
    await start();
    await game.handleCommand(input(ana.participantId, BUTTONS.right, 1));
    await advance(120);
    const frozen = state();
    await game.participantDisconnected?.(bia.participantId);
    expect(state()).toMatchObject({ phase: 'paused', waitingFor: bia.participantId });
    expect(loop.running).toBe(false);
    expect(privateOf(ana.participantId)?.phase).toBe('paused');
    // Input while paused is kept for the resume.
    await game.handleCommand(input(ana.participantId, BUTTONS.left, 2));
    await advance(600);
    expect(state()).toMatchObject({
      clockMs: frozen.clockMs,
      tick: frozen.tick,
      characters: { fire: { x: frozen.characters.fire.x } },
    });
    await game.participantReconnected?.(bia);
    expect(state()).toMatchObject({
      phase: 'countdown',
      waitingFor: null,
      clockMs: frozen.clockMs,
      countdownEndTick: frozen.tick + COUNTDOWN_STEPS,
    });
    await advance(COUNTDOWN_STEPS);
    expect(state()).toMatchObject({ phase: 'playing', clockMs: frozen.clockMs });
    await advance(30);
    expect(state().characters.fire.facing).toBe(-1);
  });

  it('freezes on Pause until the host resumes, even with everyone online', async () => {
    const { game, state, advance, loop, privateOf, start } = await running({
      participants: [ana, bia],
    });
    await start();
    await advance(120);
    const frozen = state();
    await game.handleCommand(host(FIREWATER_COMMANDS.levelPause));
    expect(state()).toMatchObject({ phase: 'paused', pausedByHost: true, waitingFor: null });
    expect(loop.running).toBe(false);
    expect(privateOf(ana.participantId)?.phase).toBe('paused');
    await expect(game.handleCommand(host(FIREWATER_COMMANDS.levelPause))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await game.participantDisconnected?.(bia.participantId);
    await game.participantReconnected?.(bia);
    await advance(600);
    expect(state()).toMatchObject({ phase: 'paused', tick: frozen.tick, clockMs: frozen.clockMs });
    await game.handleCommand(host(FIREWATER_COMMANDS.levelResume));
    expect(state()).toMatchObject({
      phase: 'countdown',
      pausedByHost: false,
      countdownEndTick: frozen.tick + COUNTDOWN_STEPS,
    });
    expect(loop.running).toBe(true);
    await expect(game.handleCommand(host(FIREWATER_COMMANDS.levelResume))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('resumes a reloaded phone: its private state is current and its restarted `seq` is heard', async () => {
    const { game, state, privateOf, advance, start } = await running({
      participants: [ana, bia],
      levels: [playground()],
    });
    await start();
    for (let seq = 1; seq <= 40; seq += 1) {
      await game.handleCommand(input(ana.participantId, seq % 2 === 0 ? 0 : BUTTONS.right, seq));
    }
    await game.handleCommand(input(ana.participantId, BUTTONS.right, 41));
    for (let i = 0; i < 200 && state().characters.fire.alive; i += 1) await advance(1);
    // The phone reloads: the platform reports the drop and the return; the snapshot is its last private state.
    await game.participantDisconnected?.(ana.participantId);
    await game.participantReconnected?.(ana);
    expect(privateOf(ana.participantId)).toMatchObject({
      role: 'fire',
      phase: 'countdown',
      hearts: 2,
      gems: { collected: 1, total: 1 },
      alive: false,
    });
    await advance(COUNTDOWN_STEPS + RESPAWN_STEPS);
    expect(state().characters.fire.alive).toBe(true);
    const x = state().characters.fire.x;
    await game.handleCommand(input(ana.participantId, BUTTONS.left, 1));
    await advance(30);
    expect(state().characters.fire.x).toBeLessThan(x);
  });

  it('abandons the level and goes back to its lobby when a player leaves', async () => {
    const { game, state, advance, loop, start } = await running({ participants: [ana, bia] });
    await start();
    await advance(30);
    const tick = state().tick;
    await game.participantLeft?.(bia.participantId);
    expect(state()).toMatchObject({
      phase: 'lobby',
      levelIndex: 0,
      attempt: 0,
      tick,
      clockMs: 180_000,
      roles: { fire: { ...ana, online: true }, water: null },
    });
    expect(loop.running).toBe(false);
  });

  it('restarts a level into Paused while a player is offline', async () => {
    const { game, state, advance, loop, start } = await running({ participants: [ana, bia] });
    await start();
    await advance(10);
    await game.participantDisconnected?.(ana.participantId);
    await game.handleCommand(host(FIREWATER_COMMANDS.levelRestart));
    expect(state()).toMatchObject({ phase: 'paused', attempt: 2, waitingFor: ana.participantId });
    expect(loop.running).toBe(false);
    await game.participantReconnected?.(ana);
    expect(state()).toMatchObject({ phase: 'countdown', attempt: 2 });
    expect(loop.running).toBe(true);
  });
});

describe('Fire x Water server: lifecycle', () => {
  it('stops the loop on stop, refuses commands afterwards and never restarts the timer', async () => {
    const { game, loop } = await running({ participants: [ana, bia] });
    await game.handleCommand(host(FIREWATER_COMMANDS.levelStart));
    await game.participantDisconnected?.(bia.participantId);
    await game.stop();
    await game.stop();
    expect(loop.running).toBe(false);
    const timers = loop.timers;
    await game.participantReconnected?.(bia);
    expect(loop.running).toBe(false);
    expect(loop.timers).toBe(timers);
    await expect(game.handleCommand(input(ana.participantId, 1, 1))).rejects.toMatchObject({
      code: 'EXPERIENCE_NOT_READY',
    });
  });

  it('stops on a fault in the step loop: no timer left, and the next call fails with a plain error', async () => {
    const { game, loop, start, advance, breakClock } = await running({ participants: [ana, bia] });
    await start();
    breakClock();
    await advance(1);
    expect(loop.running).toBe(false);
    // A plain error, not an ExperienceError: the Runtime stops the instance and logs it (GDD §10).
    const command = game.handleCommand(input(ana.participantId, BUTTONS.right, 1));
    await expect(command).rejects.toThrow('step loop failed');
    await expect(command).rejects.not.toBeInstanceOf(ExperienceError);
    const notice = game.participantDisconnected?.(bia.participantId);
    await expect(notice).rejects.not.toBeInstanceOf(ExperienceError);
    await expect(game.participantReconnected?.(bia)).rejects.toThrow('step loop failed');
    expect(loop.running).toBe(false);
  });

  it('stops the same way when a loop publication fails', async () => {
    const { game, loop, start, advance, breakPublishing } = await running({
      participants: [ana, bia],
    });
    await start();
    breakPublishing();
    await advance(3);
    expect(loop.running).toBe(false);
    const timers = loop.timers;
    await expect(
      game.handleCommand(host(FIREWATER_COMMANDS.levelRestart)),
    ).rejects.not.toBeInstanceOf(ExperienceError);
    expect(loop.running).toBe(false);
    expect(loop.timers).toBe(timers);
  });

  it('clears the timer on dispose and tolerates repeated calls', async () => {
    const { game, loop, start } = await running({ participants: [ana, bia] });
    await start();
    expect(loop.running).toBe(true);
    await game.dispose();
    await game.dispose();
    await game.stop();
    expect(loop.running).toBe(false);
    await expect(game.participantReconnected?.(ana)).resolves.toBeUndefined();
  });
});
