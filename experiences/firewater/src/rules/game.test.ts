import { describe, expect, it } from 'vitest';

import {
  BODY_H,
  BUTTONS,
  FIREWATER_EVENTS,
  firewaterPublicStateSchema,
  SUBTILE,
  type Element,
} from '../contracts.js';
import {
  applyInput,
  connectParticipant,
  COUNTDOWN_STEPS,
  createGame,
  dropParticipant,
  leaveParticipant,
  pauseLevel,
  playLevel,
  publicStateOf,
  restartLevel,
  setHearts,
  setRespawn,
  setTimeLimit,
  resumeLevel,
  seatOf,
  startLevel,
  stepGame,
  type Game,
  type GameEvent,
  type GameSetup,
} from './game.js';
import { validateLevel, type Level } from './level.js';
import { BUILT_IN_LEVELS } from './levels/index.js';
import { RESPAWN_STEPS, SAFE_SPOT_DISTANCE } from './physics.js';
import { spawnTopLeft, toWire } from './state.js';
import {
  FLOOR_Y,
  holdButtons,
  lobbyPublicState,
  PLAYERS,
  runScript,
  seatedGame,
  sendButtons,
  testLevel,
  type ScriptStep,
  type TestLevelOptions,
} from './test-support.js';

const ON_FLOOR = FLOOR_Y - BODY_H;
const FIRE_ID = PLAYERS.fire.participantId;
const WATER_ID = PLAYERS.water.participantId;
const ANA = { participantId: 'p-ana', nickname: 'Ana' };
const BIA = { participantId: 'p-bia', nickname: 'Bia' };
const CAI = { participantId: 'p-cai', nickname: 'Cai' };
const DAN = { participantId: 'p-dan', nickname: 'Dan' };
const online = (who: { participantId: string; nickname: string }) => ({ ...who, online: true });

function level(options: TestLevelOptions = {}): Level {
  const built = testLevel(options);
  expect(validateLevel(built)).toEqual([]);
  return built;
}

/**
 * Doors on the spawns and no gems: the level clears on the first played step. It breaks one level rule on purpose,
 * each door on its start (`OVERLAP`); the game plays any level it is given.
 */
function instantClear(): Level {
  const built = testLevel({ doors: { fire: [2, 15], water: [4, 15] } });
  expect(validateLevel(built).map((issue) => issue.code)).toEqual(['OVERLAP', 'OVERLAP']);
  return built;
}
/** A water pool three tiles right of Fire's spawn: Fire walking right dies in it. */
const waterPool = () => level({ paint: [{ at: [8, FLOOR_Y], tiles: 'WWW' }] });

/** A game in its lobby with both players seated and online. */
function newGame(levels: Level[], setup: Partial<GameSetup> = {}): Game {
  return seatedGame({ levels, startLevelIndex: 0, hearts: 3, ...setup });
}

/** A game in its lobby with nobody in the room. */
function emptyGame(levels: Level[] = [level()]): Game {
  return createGame({ levels, startLevelIndex: 0, hearts: 3 });
}

function steps(game: Game, count: number, masks: ScriptStep = {}): GameEvent[] {
  return runScript(game, holdButtons(count, masks));
}

/** A game whose level is in play: started and past its countdown. */
function playing(levels: Level[], setup: Partial<GameSetup> = {}): Game {
  const game = newGame(levels, setup);
  expect(startLevel(game).ok).toBe(true);
  steps(game, COUNTDOWN_STEPS);
  expect(game.phase).toBe('playing');
  return game;
}

function stand(game: Game, element: Element, x: number): void {
  Object.assign(game.world.characters[element], { x, y: ON_FLOOR, vx: 0, vy: 0, grounded: true });
}

/** Steps with `masks` held until `element` dies; returns that step's events. */
function walkToDeath(game: Game, element: Element, masks: ScriptStep): GameEvent[] {
  for (let i = 0; i < 300; i += 1) {
    const events = steps(game, 1, masks);
    if (!game.world.characters[element].alive) return events;
  }
  throw new Error(`${element} never died`);
}

describe('lobby and start', () => {
  it('opens in the lobby of the start level, as `lobbyPublicState` describes it', () => {
    const levels = [level(), level({ gems: [{ element: 'fire', at: [9, 15] }] })];
    const game = createGame({ levels, startLevelIndex: 1, hearts: 4, timeLimitSeconds: 90 });
    expect(publicStateOf(game)).toEqual(
      lobbyPublicState({
        level: levels[1] as Level,
        levelIndex: 1,
        hearts: 4,
        timeLimitMs: 90_000,
        timeChoice: '90',
      }),
    );
    expect(stepGame(game)).toEqual([]);
    expect(game.tick).toBe(0);
  });

  it.each(BUILT_IN_LEVELS.map((built, index) => [built.id, index] as const))(
    '%s: a lobby with the characters at their spawns, the level at rest and the clock full',
    (_id, index) => {
      const built = BUILT_IN_LEVELS[index] as Level;
      const state = publicStateOf(
        createGame({ levels: BUILT_IN_LEVELS, startLevelIndex: index, hearts: 3 }),
      );
      expect(firewaterPublicStateSchema.safeParse(state).success).toBe(true);
      expect(state).toMatchObject({
        phase: 'lobby',
        levelIndex: index,
        attempt: 0,
        tick: 0,
        countdownEndTick: null,
        clockMs: 180_000,
        timeLimitMs: 180_000,
        roles: { fire: null, water: null },
        waitingFor: null,
        pausedByHost: false,
        outcome: null,
        clears: [],
      });
      const [sx, sy] = spawnTopLeft(built.spawns.water);
      expect(state.characters.water).toEqual({
        x: toWire(sx),
        y: toWire(sy),
        facing: 1,
        alive: true,
        respawnSteps: 0,
        hearts: 3,
        gems: 0,
      });
      expect(state.devices).toEqual(built.devices.map(() => false));
      expect(state.gems).toEqual(built.gems.map(() => false));
      expect(state.movers).toEqual(
        built.movers.map((mover) => [mover.from[0] * SUBTILE, mover.from[1] * SUBTILE]),
      );
      expect(state.doorsOpen).toEqual({ fire: false, water: false });
    },
  );

  it('opens from the start the door of an element without gems', () => {
    const game = emptyGame([level({ gems: [{ element: 'fire', at: [9, 15] }] })]);
    expect(publicStateOf(game).doorsOpen).toEqual({ fire: false, water: true });
  });

  it('starts a level only with both roles seated and online', () => {
    const game = emptyGame();
    expect(startLevel(game)).toMatchObject({ ok: false });
    connectParticipant(game, ANA);
    expect(startLevel(game)).toMatchObject({ ok: false });
    connectParticipant(game, BIA);
    dropParticipant(game, BIA.participantId);
    expect(startLevel(game)).toMatchObject({ ok: false });
    expect(game.phase).toBe('lobby');
    connectParticipant(game, BIA);
    expect(startLevel(game)).toMatchObject({ ok: true });
  });

  it('starts from the lobby only, with a 3-2-1 that ends at "go"', () => {
    const game = newGame([level()]);
    const started = startLevel(game);
    expect(started).toEqual({
      ok: true,
      events: [
        { type: FIREWATER_EVENTS.levelStarted, payload: { levelIndex: 0, attempt: 1 } },
        { type: 'phaseChanged', phase: 'countdown' },
      ],
    });
    expect(publicStateOf(game)).toMatchObject({
      phase: 'countdown',
      attempt: 1,
      countdownEndTick: COUNTDOWN_STEPS,
    });
    expect(startLevel(game)).toMatchObject({ ok: false });
    steps(game, COUNTDOWN_STEPS - 1);
    expect(game.phase).toBe('countdown');
    expect(steps(game, 1)).toEqual([{ type: 'phaseChanged', phase: 'playing' }]);
    expect(publicStateOf(game)).toMatchObject({
      phase: 'playing',
      countdownEndTick: null,
      tick: COUNTDOWN_STEPS,
      clockMs: 180_000,
    });
  });

  it('stores input sent during the countdown and applies it from "go"', () => {
    const game = newGame([level()]);
    startLevel(game);
    stepGame(game);
    // Fire holds right; Water taps Jump. Phones send only changes, so nothing more arrives.
    sendButtons(game, 'fire', BUTTONS.right);
    sendButtons(game, 'water', BUTTONS.jump);
    sendButtons(game, 'water', 0);
    for (let i = 1; i < COUNTDOWN_STEPS; i += 1) stepGame(game);
    expect(game.phase).toBe('playing');
    expect(game.world.characters.fire.x).toBe(2.1);
    expect(game.world.characters.water.y).toBeCloseTo(ON_FLOOR, 9);
    stepGame(game);
    expect(game.world.characters.water.vy).toBeLessThan(0);
    for (let i = 0; i < 30; i += 1) stepGame(game);
    expect(game.world.characters.fire.x).toBeGreaterThan(3);
  });
});

describe('hearts, death and respawn', () => {
  it('costs a heart; the character vanishes, ignores input for 90 steps and reappears at its spawn', () => {
    const target = level({
      paint: [{ at: [8, FLOOR_Y], tiles: 'WWW' }],
      gems: [{ element: 'water', at: [12, 15] }],
      devices: [{ id: 'lever', kind: 'lever', at: [20, 15] }],
      movers: [
        {
          id: 'lift',
          kind: 'platform',
          size: [2, 1],
          from: [22, 13],
          to: [22, 9],
          speed: 1,
          triggeredBy: ['lever'],
        },
      ],
    });
    const game = playing([target]);
    // The rest of the world: a lever on (its lift rising), a gem collected, the partner somewhere.
    game.world.devices[0] = true;
    game.world.gems[0] = true;
    stand(game, 'water', 15.3);

    const died = walkToDeath(game, 'fire', { fire: BUTTONS.right });
    expect(died).toContainEqual({
      type: FIREWATER_EVENTS.playerDied,
      payload: { element: 'fire', cause: 'water', heartsLeft: 2 },
    });
    const at = { x: game.world.characters.fire.x, y: game.world.characters.fire.y };
    expect(publicStateOf(game).characters.fire).toMatchObject({
      alive: false,
      respawnSteps: RESPAWN_STEPS,
      hearts: 2,
    });
    const before = publicStateOf(game);
    const lift = game.world.movers[0]?.y ?? 0;

    // Dead: input ignored, the body stays where it died, the world carries on.
    steps(game, RESPAWN_STEPS - 1, { fire: BUTTONS.left | BUTTONS.jump });
    expect(game.world.characters.fire).toMatchObject({ alive: false, respawnSteps: 1, ...at });
    expect(steps(game, 1, { fire: BUTTONS.left })).toContainEqual({
      type: 'respawned',
      element: 'fire',
    });
    expect(game.world.characters.fire).toMatchObject({
      alive: true,
      respawnSteps: 0,
      x: 2.1,
      facing: 1,
      grounded: true,
    });
    expect(game.world.characters.fire.y).toBeCloseTo(ON_FLOOR, 9);

    const after = publicStateOf(game);
    expect(after).toMatchObject({
      devices: before.devices,
      gems: before.gems,
      doorsOpen: before.doorsOpen,
      phase: 'playing',
      characters: { water: before.characters.water },
    });
    expect(after.clockMs).toBe(before.clockMs - 1500);
    expect(game.world.movers[0]?.y).toBeLessThan(lift);
    expect(game.hearts).toEqual({ fire: 2, water: 3 });
  });

  it('releases a hold button the dead character stood on, so what it drives returns', () => {
    const target = level({
      // A water pool level with the floor, next to the button: standing at its edge touches the liquid.
      paint: [{ at: [8, 15], tiles: 'W' }],
      devices: [{ id: 'button', kind: 'button', at: [7, 15] }],
      movers: [
        {
          id: 'gate',
          kind: 'gate',
          size: [1, 3],
          from: [14, 12],
          to: [14, 8],
          speed: 8,
          triggeredBy: ['button'],
        },
      ],
    });
    const game = playing([target]);
    const events: GameEvent[] = [];
    for (let i = 0; i < 300 && game.world.characters.fire.alive; i += 1) {
      events.push(...steps(game, 1, { fire: BUTTONS.right }));
    }
    const death = events.findIndex((event) => event.type === FIREWATER_EVENTS.playerDied);
    expect(events[0]).toEqual({ type: 'deviceChanged', deviceIndex: 0, active: true });
    expect(death).toBeGreaterThan(0);
    // Released in the step of the death.
    expect(events.slice(death + 1)).toEqual([
      { type: 'deviceChanged', deviceIndex: 0, active: false },
    ]);
    expect(game.world.movers[0]?.y).toBeLessThan(12);
    steps(game, 40);
    expect(game.world.movers[0]).toEqual({ x: 14, y: 12 });
  });

  it('fails the level on the death that takes the last heart ("Out of hearts")', () => {
    const game = playing([waterPool()]);
    for (const heartsLeft of [2, 1]) {
      walkToDeath(game, 'fire', { fire: BUTTONS.right });
      expect(game.hearts.fire).toBe(heartsLeft);
      steps(game, RESPAWN_STEPS);
      expect(game.world.characters.fire.alive).toBe(true);
    }
    const events = walkToDeath(game, 'fire', { fire: BUTTONS.right });
    expect(events).toEqual([
      {
        type: FIREWATER_EVENTS.playerDied,
        payload: { element: 'fire', cause: 'water', heartsLeft: 0 },
      },
      {
        type: FIREWATER_EVENTS.levelFailed,
        payload: { levelIndex: 0, reason: 'hearts', timeMs: game.outcome?.timeMs },
      },
      { type: 'phaseChanged', phase: 'failed' },
    ]);
    expect(publicStateOf(game)).toMatchObject({
      phase: 'failed',
      outcome: { result: 'failed', reason: 'hearts' },
      characters: { fire: { alive: false, respawnSteps: 0, hearts: 0 } },
    });
    const tick = game.tick;
    expect(steps(game, 120)).toEqual([]);
    expect(game.tick).toBe(tick);
  });

  it('takes the hearts from the configuration', () => {
    const game = playing([waterPool()], { hearts: 1 });
    expect(publicStateOf(game).characters.water.hearts).toBe(1);
    walkToDeath(game, 'fire', { fire: BUTTONS.right });
    expect(game.phase).toBe('failed');
  });
});

describe('clock and outcome', () => {
  it('runs the clock only in play and fails the level when it reaches zero ("Time\'s up")', () => {
    const game = newGame([level()], { timeLimitSeconds: 60 });
    expect(publicStateOf(game).clockMs).toBe(60_000);
    startLevel(game);
    steps(game, COUNTDOWN_STEPS);
    expect(publicStateOf(game).clockMs).toBe(60_000);
    steps(game, 60);
    expect(publicStateOf(game).clockMs).toBe(59_000);
    const events = steps(game, 60 * 59);
    expect(events).toEqual([
      {
        type: FIREWATER_EVENTS.levelFailed,
        payload: { levelIndex: 0, reason: 'time', timeMs: 60_000 },
      },
      { type: 'phaseChanged', phase: 'failed' },
    ]);
    expect(publicStateOf(game)).toMatchObject({
      phase: 'failed',
      clockMs: 0,
      outcome: { result: 'failed', reason: 'time', timeMs: 60_000 },
    });
  });

  it('gives every level 180 s until the host sets another limit', () => {
    expect(newGame([level()]).timeLimitMs).toBe(180_000);
  });

  it('clears when both characters are alive in their own open doors', () => {
    const game = playing([instantClear(), instantClear()]);
    expect(game.phase).toBe('playing');
    const events = steps(game, 1);
    expect(events).toEqual([
      {
        type: FIREWATER_EVENTS.levelCleared,
        payload: { levelIndex: 0, timeMs: 17, hearts: { fire: 3, water: 3 } },
      },
      { type: 'phaseChanged', phase: 'cleared' },
    ]);
    expect(publicStateOf(game)).toMatchObject({
      phase: 'cleared',
      outcome: { result: 'cleared', reason: null, timeMs: 17 },
      clears: [{ levelIndex: 0, timeMs: 17 }],
    });
  });

  it('does not clear while a door is closed or a character is outside its own door', () => {
    const game = playing([level({ gems: [{ element: 'fire', at: [20, 15] }] }), level()]);
    stand(game, 'fire', 27.1);
    stand(game, 'water', 29.1);
    steps(game, 10);
    expect(game.phase).toBe('playing');
    game.world.doorsOpen.fire = true;
    stand(game, 'water', 25.1);
    steps(game, 1);
    expect(game.phase).toBe('playing');
    stand(game, 'water', 29.1);
    steps(game, 1);
    expect(game.phase).toBe('cleared');
  });

  it('checks the clear before the clock: a clear on the last step counts', () => {
    const atTheEnd = (inDoors: boolean) => {
      const game = playing([level(), level()], { timeLimitSeconds: 60 });
      game.playedSteps = 60 * 60 - 1;
      if (inDoors) {
        stand(game, 'fire', 27.1);
        stand(game, 'water', 29.1);
      }
      steps(game, 1);
      return publicStateOf(game);
    };
    expect(atTheEnd(true)).toMatchObject({
      phase: 'cleared',
      clockMs: 0,
      outcome: { result: 'cleared', timeMs: 60_000 },
    });
    expect(atTheEnd(false)).toMatchObject({
      phase: 'failed',
      outcome: { result: 'failed', reason: 'time', timeMs: 60_000 },
    });
  });
});

describe('playing on, restart and the clears', () => {
  it('plays the next level after a clear with Play level, and finishes after the last level', () => {
    const game = newGame([instantClear(), instantClear()]);
    startLevel(game);
    steps(game, COUNTDOWN_STEPS + 1);
    expect(game.phase).toBe('cleared');
    expect(playLevel(game, 1)).toEqual({
      ok: true,
      events: [
        { type: FIREWATER_EVENTS.levelStarted, payload: { levelIndex: 1, attempt: 1 } },
        { type: 'phaseChanged', phase: 'countdown' },
      ],
    });
    steps(game, COUNTDOWN_STEPS + 1);
    expect(publicStateOf(game)).toMatchObject({
      phase: 'finished',
      levelIndex: 1,
      outcome: { result: 'cleared' },
      clears: [
        { levelIndex: 0, timeMs: 17 },
        { levelIndex: 1, timeMs: 17 },
      ],
    });
  });

  it('restarts a failed level with Restart level', () => {
    const game = playing([waterPool(), level()], { hearts: 1 });
    walkToDeath(game, 'fire', { fire: BUTTONS.right });
    expect(game.phase).toBe('failed');
    expect(restartLevel(game)).toMatchObject({ ok: true });
    expect(publicStateOf(game)).toMatchObject({ phase: 'countdown', levelIndex: 0, attempt: 2 });
  });

  it('restarts from any phase but the lobby with the level reset, full hearts and a fresh clock', () => {
    const game = newGame([waterPool()]);
    expect(restartLevel(game)).toMatchObject({ ok: false });
    startLevel(game);
    expect(restartLevel(game)).toMatchObject({ ok: true });
    expect(game.attempt).toBe(2);
    steps(game, COUNTDOWN_STEPS);
    walkToDeath(game, 'fire', { fire: BUTTONS.right });
    const tick = game.tick;
    expect(restartLevel(game)).toEqual({
      ok: true,
      events: [
        { type: FIREWATER_EVENTS.levelStarted, payload: { levelIndex: 0, attempt: 3 } },
        { type: 'phaseChanged', phase: 'countdown' },
      ],
    });
    expect(publicStateOf(game)).toMatchObject({
      phase: 'countdown',
      attempt: 3,
      tick,
      countdownEndTick: tick + COUNTDOWN_STEPS,
      clockMs: 180_000,
      outcome: null,
      characters: {
        fire: { alive: true, hearts: 3, x: Math.round(2.1 * 16) },
        water: { alive: true, hearts: 3 },
      },
    });
  });

  it('replays the last level when restarted from the final summary', () => {
    const game = playing([instantClear()]);
    steps(game, 1);
    expect(game.phase).toBe('finished');
    expect(restartLevel(game)).toMatchObject({ ok: true });
    expect(publicStateOf(game)).toMatchObject({
      phase: 'countdown',
      levelIndex: 0,
      attempt: 2,
      outcome: null,
      clears: [{ levelIndex: 0, timeMs: 17 }],
    });
    steps(game, COUNTDOWN_STEPS + 1);
    expect(game.phase).toBe('finished');
  });

  it('keeps the latest clear time of each level', () => {
    const game = playing([level(), level()]);
    const clearAfter = (played: number) => {
      steps(game, played - 1);
      stand(game, 'fire', 27.1);
      stand(game, 'water', 29.1);
      steps(game, 1);
      expect(game.phase).not.toBe('playing');
    };
    clearAfter(120);
    expect(game.clears).toEqual([{ levelIndex: 0, timeMs: 2000 }]);
    restartLevel(game);
    steps(game, COUNTDOWN_STEPS);
    clearAfter(180);
    expect(game.clears).toEqual([{ levelIndex: 0, timeMs: 3000 }]);
    playLevel(game, 1);
    steps(game, COUNTDOWN_STEPS);
    clearAfter(60);
    expect(game.clears).toEqual([
      { levelIndex: 0, timeMs: 3000 },
      { levelIndex: 1, timeMs: 1000 },
    ]);
    expect(game.phase).toBe('finished');
  });
});

describe('play level', () => {
  it('starts any level from the lobby: none waits for the ones before it to be cleared', () => {
    const game = newGame([instantClear(), instantClear(), instantClear()]);
    expect(playLevel(game, 2)).toEqual({
      ok: true,
      events: [
        { type: FIREWATER_EVENTS.levelStarted, payload: { levelIndex: 2, attempt: 1 } },
        { type: 'phaseChanged', phase: 'countdown' },
      ],
    });
    expect(publicStateOf(game)).toMatchObject({ phase: 'countdown', levelIndex: 2, attempt: 1 });
  });

  it('starts the chosen level from any phase; the same level again is a new attempt', () => {
    const game = playing([waterPool(), instantClear(), instantClear()], { hearts: 1 });
    const play = (levelIndex: number) => {
      expect(playLevel(game, levelIndex)).toMatchObject({ ok: true });
      return publicStateOf(game);
    };
    expect(play(1)).toMatchObject({ phase: 'countdown', levelIndex: 1, attempt: 1 });
    steps(game, COUNTDOWN_STEPS + 1);
    expect(game.phase).toBe('cleared');
    expect(play(0)).toMatchObject({ phase: 'countdown', levelIndex: 0, attempt: 1 });
    steps(game, COUNTDOWN_STEPS);
    walkToDeath(game, 'fire', { fire: BUTTONS.right });
    expect(game.phase).toBe('failed');
    expect(play(0)).toMatchObject({
      phase: 'countdown',
      levelIndex: 0,
      attempt: 2,
      outcome: null,
      characters: { fire: { alive: true, hearts: 1 } },
    });
    expect(play(2)).toMatchObject({ phase: 'countdown', levelIndex: 2, attempt: 1 });
    steps(game, COUNTDOWN_STEPS + 1);
    expect(game.phase).toBe('finished');
    // From the final summary back to the first level; the clears stay for the next final summary.
    expect(play(0)).toMatchObject({
      phase: 'countdown',
      levelIndex: 0,
      attempt: 1,
      clears: [
        { levelIndex: 1, timeMs: 17 },
        { levelIndex: 2, timeMs: 17 },
      ],
    });
  });

  it("opens the chosen level's lobby while a player is offline or a role is empty", () => {
    const game = playing([instantClear(), level()]);
    dropParticipant(game, WATER_ID);
    expect(game.phase).toBe('paused');
    expect(playLevel(game, 1)).toEqual({
      ok: true,
      events: [{ type: 'phaseChanged', phase: 'lobby' }],
    });
    expect(publicStateOf(game)).toMatchObject({ phase: 'lobby', levelIndex: 1, attempt: 0 });
    leaveParticipant(game, WATER_ID);
    expect(playLevel(game, 0)).toEqual({ ok: true, events: [] });
    expect(publicStateOf(game)).toMatchObject({
      phase: 'lobby',
      levelIndex: 0,
      roles: { water: null },
    });
    connectParticipant(game, CAI);
    expect(startLevel(game)).toMatchObject({ ok: true });
    expect(game.levelIndex).toBe(0);
  });

  it('plays an earlier level after the last one finished', () => {
    const game = playing([instantClear(), instantClear(), instantClear()]);
    expect(playLevel(game, 2)).toMatchObject({ ok: true });
    steps(game, COUNTDOWN_STEPS + 1);
    expect(game.phase).toBe('finished');
    expect(playLevel(game, 1)).toMatchObject({ ok: true });
    expect(publicStateOf(game)).toMatchObject({
      phase: 'countdown',
      levelIndex: 1,
      levelNumber: 2,
      attempt: 1,
    });
  });

  it('refuses a level outside the list', () => {
    const game = newGame([level()]);
    expect(playLevel(game, 1)).toMatchObject({ ok: false });
    expect(playLevel(game, -1)).toMatchObject({ ok: false });
    expect(game.phase).toBe('lobby');
  });
});

describe('host pause', () => {
  it('freezes a level in play until the host resumes it, then carries on after a 3-2-1', () => {
    const game = playing([level()]);
    steps(game, 60, { fire: BUTTONS.right });
    const frozen = publicStateOf(game);
    expect(pauseLevel(game)).toEqual({
      ok: true,
      events: [{ type: 'phaseChanged', phase: 'paused' }],
    });
    expect(steps(game, 120, { fire: BUTTONS.left })).toEqual([]);
    expect(publicStateOf(game)).toEqual({ ...frozen, phase: 'paused', pausedByHost: true });
    expect(resumeLevel(game)).toEqual({
      ok: true,
      events: [{ type: 'phaseChanged', phase: 'countdown' }],
    });
    expect(game.countdownEndTick).toBe(frozen.tick + COUNTDOWN_STEPS);
    steps(game, COUNTDOWN_STEPS);
    expect(publicStateOf(game)).toMatchObject({
      phase: 'playing',
      clockMs: frozen.clockMs,
      pausedByHost: false,
    });
  });

  it('pauses a countdown too, once, and resumes only a level the host paused', () => {
    const game = newGame([instantClear(), instantClear()]);
    expect(pauseLevel(game)).toMatchObject({ ok: false });
    expect(resumeLevel(game)).toMatchObject({ ok: false });
    startLevel(game);
    expect(pauseLevel(game)).toMatchObject({ ok: true });
    expect(publicStateOf(game)).toMatchObject({ phase: 'paused', countdownEndTick: null });
    expect(pauseLevel(game)).toMatchObject({ ok: false });
    expect(resumeLevel(game)).toMatchObject({ ok: true });
    expect(resumeLevel(game)).toMatchObject({ ok: false });
    steps(game, COUNTDOWN_STEPS + 1);
    expect(game.phase).toBe('cleared');
    expect(pauseLevel(game)).toMatchObject({ ok: false });
  });

  it('stays paused when a player comes back, and after Resume waits for a player still offline', () => {
    const game = playing([level()]);
    dropParticipant(game, WATER_ID);
    expect(pauseLevel(game)).toEqual({ ok: true, events: [] });
    expect(publicStateOf(game)).toMatchObject({ pausedByHost: true, waitingFor: WATER_ID });
    expect(connectParticipant(game, PLAYERS.water)).toEqual([]);
    expect(game.phase).toBe('paused');
    dropParticipant(game, FIRE_ID);
    expect(resumeLevel(game)).toEqual({ ok: true, events: [] });
    expect(publicStateOf(game)).toMatchObject({
      phase: 'paused',
      pausedByHost: false,
      waitingFor: FIRE_ID,
    });
    expect(connectParticipant(game, PLAYERS.fire)).toEqual([
      { type: 'phaseChanged', phase: 'countdown' },
    ]);
  });

  it('forgets the pause when the level is set up again or abandoned', () => {
    const game = playing([level(), level()]);
    pauseLevel(game);
    expect(restartLevel(game)).toMatchObject({ ok: true });
    expect(publicStateOf(game)).toMatchObject({ phase: 'countdown', pausedByHost: false });
    pauseLevel(game);
    expect(playLevel(game, 1)).toMatchObject({ ok: true });
    expect(publicStateOf(game)).toMatchObject({ phase: 'countdown', pausedByHost: false });
    pauseLevel(game);
    leaveParticipant(game, FIRE_ID);
    expect(publicStateOf(game)).toMatchObject({ phase: 'lobby', pausedByHost: false });
  });
});

describe('seats', () => {
  it('seats the first to join as Fire and the second as Water; a third waits without a role', () => {
    const game = emptyGame();
    connectParticipant(game, ANA);
    connectParticipant(game, BIA);
    connectParticipant(game, CAI);
    expect(publicStateOf(game).roles).toEqual({ fire: online(ANA), water: online(BIA) });
    expect(seatOf(game, ANA.participantId)).toBe('fire');
    expect(seatOf(game, BIA.participantId)).toBe('water');
    expect(seatOf(game, CAI.participantId)).toBeNull();
  });

  it('keeps a role across a reconnection and frees it on leave for the next to join', () => {
    const game = emptyGame();
    connectParticipant(game, ANA);
    connectParticipant(game, BIA);
    dropParticipant(game, ANA.participantId);
    expect(publicStateOf(game).roles.fire).toEqual({ ...ANA, online: false });
    connectParticipant(game, ANA);
    expect(publicStateOf(game).roles.fire).toEqual(online(ANA));
    expect(leaveParticipant(game, ANA.participantId)).toEqual([]);
    expect(publicStateOf(game).roles.fire).toBeNull();
    connectParticipant(game, CAI);
    expect(publicStateOf(game).roles).toEqual({ fire: online(CAI), water: online(BIA) });
  });

  it('gives a freed role at once to the first participant waiting, in arrival order', () => {
    const game = emptyGame();
    for (const who of [ANA, BIA, CAI, DAN]) connectParticipant(game, who);
    leaveParticipant(game, BIA.participantId);
    expect(publicStateOf(game).roles).toEqual({ fire: online(ANA), water: online(CAI) });
    expect(seatOf(game, DAN.participantId)).toBeNull();
  });

  it("gives the freed role a fresh `seq`: the newcomer's first sends are heard", () => {
    const game = emptyGame();
    for (const who of [ANA, BIA, CAI]) connectParticipant(game, who);
    startLevel(game);
    applyInput(game, BIA.participantId, { buttons: BUTTONS.right, seq: 50 });
    expect(leaveParticipant(game, BIA.participantId)).toEqual([
      { type: 'phaseChanged', phase: 'lobby' },
    ]);
    expect(seatOf(game, CAI.participantId)).toBe('water');
    expect(game.lastSeq.water).toBe(0);
    expect(startLevel(game)).toMatchObject({ ok: true });
    expect(applyInput(game, CAI.participantId, { buttons: BUTTONS.left, seq: 2 })).toEqual({
      ok: true,
      events: [],
    });
    expect(game.latches.water.held).toBe(BUTTONS.left);
  });

  it('refuses Restart level while a role is empty', () => {
    const game = playing([instantClear()]);
    steps(game, 1);
    expect(game.phase).toBe('finished');
    expect(leaveParticipant(game, WATER_ID)).toEqual([]);
    expect(restartLevel(game)).toMatchObject({ ok: false });
    expect(game.phase).toBe('finished');
    connectParticipant(game, CAI);
    expect(restartLevel(game)).toMatchObject({ ok: true });
    expect(publicStateOf(game).roles.water).toEqual(online(CAI));
  });
});

describe('respawn at the last safe spot', () => {
  it('brings the character back a few tiles before the pool, alive and out of it', () => {
    const game = playing([waterPool()]);
    expect(publicStateOf(game).respawnChoice).toBe('start');
    expect(setRespawn(game, 'safe-spot')).toEqual({ ok: true, events: [] });
    expect(publicStateOf(game).respawnChoice).toBe('safe-spot');

    walkToDeath(game, 'fire', { fire: BUTTONS.right });
    const fell = game.world.characters.fire.x;
    steps(game, RESPAWN_STEPS);
    expect(game.world.characters.fire).toMatchObject({ alive: true, facing: 1 });
    expect(game.world.characters.fire.x).toBeGreaterThan(2.1);
    expect(game.world.characters.fire.x).toBeLessThanOrEqual(fell - SAFE_SPOT_DISTANCE);
    // Standing there costs nothing more.
    steps(game, 60);
    expect(game.hearts.fire).toBe(2);
    expect(game.world.characters.fire.alive).toBe(true);
  });

  it('applies to a character already waiting to respawn, and back to the start the same way', () => {
    const game = playing([waterPool()]);
    walkToDeath(game, 'fire', { fire: BUTTONS.right });
    setRespawn(game, 'safe-spot');
    steps(game, RESPAWN_STEPS);
    expect(game.world.characters.fire.x).toBeGreaterThan(2.1);

    walkToDeath(game, 'fire', { fire: BUTTONS.right });
    setRespawn(game, 'start');
    steps(game, RESPAWN_STEPS);
    expect(game.world.characters.fire).toMatchObject({ x: 2.1, alive: true });
  });

  it('keeps the choice for the rest of the room session and refuses anything else', () => {
    const game = playing([level(), level()]);
    setRespawn(game, 'safe-spot');
    restartLevel(game);
    playLevel(game, 1);
    expect(publicStateOf(game).respawnChoice).toBe('safe-spot');
    // Only the two values of the list: the payload schema refuses others before the game sees them.
    expect(setRespawn(game, 'checkpoint' as never)).toMatchObject({ ok: false });
    expect(publicStateOf(game).respawnChoice).toBe('safe-spot');
  });
});

describe('hearts and time', () => {
  it('sets the hearts of the next level set up; a level under way keeps its own', () => {
    const game = playing([level(), level()]);
    expect(setHearts(game, 5)).toEqual({ ok: true, events: [] });
    expect(game.hearts).toEqual({ fire: 3, water: 3 });
    expect(publicStateOf(game).heartsChoice).toBe('5');
    restartLevel(game);
    expect(game.hearts).toEqual({ fire: 5, water: 5 });
    playLevel(game, 1);
    expect(game.hearts).toEqual({ fire: 5, water: 5 });
  });

  it('sets the time limit of the next level set up; a level under way keeps its clock', () => {
    const game = playing([level()], { timeLimitSeconds: 90 });
    expect(publicStateOf(game).timeChoice).toBe('90');
    expect(setTimeLimit(game, 120)).toEqual({ ok: true, events: [] });
    expect(game.timeLimitMs).toBe(90_000);
    expect(publicStateOf(game).timeChoice).toBe('120');
    restartLevel(game);
    expect(game.timeLimitMs).toBe(120_000);
  });

  it('applies both at once to the level waiting in the lobby', () => {
    const game = newGame([level()]);
    setHearts(game, 1);
    setTimeLimit(game, 60);
    expect(publicStateOf(game)).toMatchObject({
      phase: 'lobby',
      timeLimitMs: 60_000,
      clockMs: 60_000,
      characters: { fire: { hearts: 1 }, water: { hearts: 1 } },
    });
  });

  it('refuses hearts and limits outside the bounds', () => {
    const game = newGame([level()]);
    for (const hearts of [0, 6, 2.5]) expect(setHearts(game, hearts)).toMatchObject({ ok: false });
    for (const seconds of [59, 601, 90.5]) {
      expect(setTimeLimit(game, seconds)).toMatchObject({ ok: false });
    }
    expect(publicStateOf(game)).toMatchObject({ heartsChoice: '3', timeChoice: '180' });
  });
});

describe('presence', () => {
  it('freezes the simulation and the clock while a player is away, then resumes after a 3-2-1', () => {
    const game = playing([level()]);
    steps(game, 60, { fire: BUTTONS.right });
    const frozen = publicStateOf(game);
    expect(dropParticipant(game, WATER_ID)).toEqual([{ type: 'phaseChanged', phase: 'paused' }]);
    expect(steps(game, 120, { fire: BUTTONS.left })).toEqual([]);
    expect(publicStateOf(game)).toEqual({
      ...frozen,
      phase: 'paused',
      waitingFor: WATER_ID,
      roles: { ...frozen.roles, water: { ...PLAYERS.water, online: false } },
    });
    // Input sent while paused is kept for the resume.
    expect(connectParticipant(game, PLAYERS.water)).toEqual([
      { type: 'phaseChanged', phase: 'countdown' },
    ]);
    expect(game.countdownEndTick).toBe(frozen.tick + COUNTDOWN_STEPS);
    for (let i = 0; i < COUNTDOWN_STEPS; i += 1) stepGame(game);
    expect(publicStateOf(game)).toMatchObject({ phase: 'playing', clockMs: frozen.clockMs });
    for (let i = 0; i < 30; i += 1) stepGame(game);
    expect(game.world.characters.fire.vx).toBeLessThan(0);
  });

  it('resumes only once every seated player is back, waiting for Fire first', () => {
    const game = playing([level()]);
    dropParticipant(game, WATER_ID);
    dropParticipant(game, FIRE_ID);
    expect(publicStateOf(game).waitingFor).toBe(FIRE_ID);
    expect(connectParticipant(game, PLAYERS.fire)).toEqual([]);
    expect(publicStateOf(game)).toMatchObject({ phase: 'paused', waitingFor: WATER_ID });
    expect(connectParticipant(game, PLAYERS.water)).toEqual([
      { type: 'phaseChanged', phase: 'countdown' },
    ]);
  });

  it('pauses only a countdown or a level in play', () => {
    const game = newGame([instantClear(), instantClear()]);
    expect(dropParticipant(game, FIRE_ID)).toEqual([]);
    connectParticipant(game, PLAYERS.fire);
    startLevel(game);
    expect(dropParticipant(game, FIRE_ID)).toEqual([{ type: 'phaseChanged', phase: 'paused' }]);
    expect(publicStateOf(game)).toMatchObject({ countdownEndTick: null, waitingFor: FIRE_ID });
    connectParticipant(game, PLAYERS.fire);
    steps(game, COUNTDOWN_STEPS + 1);
    expect(game.phase).toBe('cleared');
    expect(dropParticipant(game, FIRE_ID)).toEqual([]);
    expect(publicStateOf(game).waitingFor).toBeNull();
    expect(connectParticipant(game, PLAYERS.fire)).toEqual([]);
  });

  it('ignores a participant without a role, and one it does not know', () => {
    const game = playing([level()]);
    connectParticipant(game, CAI);
    expect(dropParticipant(game, CAI.participantId)).toEqual([]);
    expect(dropParticipant(game, 'p-nobody')).toEqual([]);
    expect(leaveParticipant(game, CAI.participantId)).toEqual([]);
    expect(game.phase).toBe('playing');
  });

  it('releases the buttons of a player who drops and forgets their `seq`', () => {
    const game = playing([level()]);
    applyInput(game, FIRE_ID, { buttons: BUTTONS.right, seq: 9 });
    for (let i = 0; i < 10; i += 1) stepGame(game);
    dropParticipant(game, FIRE_ID);
    expect(game.latches.fire.held).toBe(0);
    expect(game.lastSeq.fire).toBe(0);
    connectParticipant(game, PLAYERS.fire);
    for (let i = 0; i < COUNTDOWN_STEPS + 30; i += 1) stepGame(game);
    const x = game.world.characters.fire.x;
    for (let i = 0; i < 30; i += 1) stepGame(game);
    expect(game.world.characters.fire.x).toBe(x);
  });

  it('sets a level up in Paused while a seated player is offline', () => {
    const game = playing([level()]);
    dropParticipant(game, FIRE_ID);
    expect(restartLevel(game)).toMatchObject({ ok: true });
    expect(publicStateOf(game)).toMatchObject({
      phase: 'paused',
      attempt: 2,
      countdownEndTick: null,
      waitingFor: FIRE_ID,
    });
    expect(connectParticipant(game, PLAYERS.fire)).toEqual([
      { type: 'phaseChanged', phase: 'countdown' },
    ]);
    expect(game.attempt).toBe(2);
  });

  it('abandons a level in progress or failed for its lobby when a player leaves, and moves on after a clear', () => {
    const lobbyOf = (game: Game) => ({
      phase: game.phase,
      levelIndex: game.levelIndex,
      attempt: game.attempt,
    });
    const levels = [instantClear(), instantClear(), instantClear()];

    const inPlay = playing(levels);
    const tick = inPlay.tick;
    expect(leaveParticipant(inPlay, WATER_ID)).toEqual([{ type: 'phaseChanged', phase: 'lobby' }]);
    expect(lobbyOf(inPlay)).toEqual({ phase: 'lobby', levelIndex: 0, attempt: 0 });
    expect(inPlay.tick).toBe(tick);

    const counting = newGame(levels);
    startLevel(counting);
    leaveParticipant(counting, WATER_ID);
    expect(lobbyOf(counting)).toEqual({ phase: 'lobby', levelIndex: 0, attempt: 0 });

    const paused = playing(levels);
    dropParticipant(paused, WATER_ID);
    leaveParticipant(paused, WATER_ID);
    expect(lobbyOf(paused)).toEqual({ phase: 'lobby', levelIndex: 0, attempt: 0 });

    const failed = playing([waterPool()], { hearts: 1 });
    walkToDeath(failed, 'fire', { fire: BUTTONS.right });
    leaveParticipant(failed, WATER_ID);
    expect(publicStateOf(failed)).toEqual(
      lobbyPublicState({
        level: failed.level,
        levelIndex: 0,
        hearts: 1,
        timeLimitMs: 180_000,
        tick: failed.tick,
        roles: { fire: online(PLAYERS.fire), water: null },
      }),
    );

    const cleared = playing(levels);
    steps(cleared, 1);
    leaveParticipant(cleared, FIRE_ID);
    expect(lobbyOf(cleared)).toEqual({ phase: 'lobby', levelIndex: 1, attempt: 0 });
    expect(cleared.clears).toEqual([{ levelIndex: 0, timeMs: 17 }]);

    const lobby = newGame(levels);
    expect(leaveParticipant(lobby, WATER_ID)).toEqual([]);
    const finished = playing([instantClear()]);
    steps(finished, 1);
    expect(leaveParticipant(finished, WATER_ID)).toEqual([]);
    expect(finished.phase).toBe('finished');
  });
});

describe('input', () => {
  const held = (game: Game, element: Element) => game.latches[element].held;
  const accepted = { ok: true, events: [] };

  it('is refused from a participant without a role and outside countdown, playing and paused', () => {
    const game = newGame([instantClear(), instantClear()]);
    connectParticipant(game, CAI);
    expect(applyInput(game, FIRE_ID, { buttons: BUTTONS.right, seq: 1 })).toMatchObject({
      ok: false,
    });
    startLevel(game);
    expect(applyInput(game, FIRE_ID, { buttons: BUTTONS.right, seq: 1 })).toEqual(accepted);
    expect(applyInput(game, CAI.participantId, { buttons: 1, seq: 1 })).toMatchObject({
      ok: false,
    });
    expect(applyInput(game, 'p-nobody', { buttons: 1, seq: 1 })).toMatchObject({ ok: false });
    dropParticipant(game, WATER_ID);
    expect(applyInput(game, FIRE_ID, { buttons: BUTTONS.left, seq: 2 })).toEqual(accepted);
    expect(held(game, 'fire')).toBe(BUTTONS.left);
    connectParticipant(game, PLAYERS.water);
    steps(game, COUNTDOWN_STEPS + 1);
    expect(game.phase).toBe('cleared');
    expect(applyInput(game, FIRE_ID, { buttons: 0, seq: 99 })).toMatchObject({ ok: false });
  });

  it('applies a seq higher than the last one applied, or a seq 1 (a fresh sender); ignores the rest', () => {
    const game = newGame([level()]);
    startLevel(game);
    const send = (buttons: number, seq: number) => applyInput(game, FIRE_ID, { buttons, seq });
    expect(send(BUTTONS.right, 5)).toEqual(accepted);
    expect(held(game, 'fire')).toBe(BUTTONS.right);
    // Seq 1 after seq 5: the phone reloaded or remounted without a presence notice.
    expect(send(BUTTONS.left, 1)).toEqual(accepted);
    expect(held(game, 'fire')).toBe(BUTTONS.left);
    send(BUTTONS.right, 2);
    // A duplicate and a late send are ignored, not refused.
    expect(send(0, 2)).toEqual(accepted);
    expect(held(game, 'fire')).toBe(BUTTONS.right);
    send(0, 3);
    expect(send(BUTTONS.right, 2)).toEqual(accepted);
    expect(send(BUTTONS.right, 0)).toEqual(accepted);
    expect(held(game, 'fire')).toBe(0);
    expect(game.lastSeq.fire).toBe(3);
  });

  it("keeps a `seq` per character: Water at seq 1000 does not shadow Fire's seq 2", () => {
    const game = newGame([level()]);
    startLevel(game);
    applyInput(game, FIRE_ID, { buttons: BUTTONS.right, seq: 1 });
    applyInput(game, WATER_ID, { buttons: BUTTONS.left, seq: 1000 });
    expect(applyInput(game, FIRE_ID, { buttons: 0, seq: 2 })).toEqual(accepted);
    expect(held(game, 'fire')).toBe(0);
    expect(held(game, 'water')).toBe(BUTTONS.left);
  });

  it("moves only the sender's own character: Water's input never moves Fire", () => {
    const game = playing([level()]);
    const fire = { ...game.world.characters.fire };
    const waterX = game.world.characters.water.x;
    applyInput(game, WATER_ID, { buttons: BUTTONS.right | BUTTONS.jump, seq: 1 });
    for (let i = 0; i < 60; i += 1) stepGame(game);
    expect(game.world.characters.fire).toMatchObject({ x: fire.x, y: fire.y, vx: 0 });
    expect(game.world.characters.water.x).toBeGreaterThan(waterX + 1);
    expect(held(game, 'fire')).toBe(0);
  });

  it('releases the buttons and forgets the `seq` on every level setup: the phone sends no release when play stops', () => {
    const game = playing([level()]);
    applyInput(game, FIRE_ID, { buttons: BUTTONS.right, seq: 40 });
    for (let i = 0; i < 10; i += 1) stepGame(game);
    restartLevel(game);
    expect(held(game, 'fire')).toBe(0);
    expect(game.lastSeq).toEqual({ fire: 0, water: 0 });
    for (let i = 0; i < COUNTDOWN_STEPS + 30; i += 1) stepGame(game);
    const spawn = game.world.characters.fire.x;
    expect(spawn).toBe(2.1);
    // The phone's counter goes on; its next change is heard.
    expect(applyInput(game, FIRE_ID, { buttons: BUTTONS.right, seq: 41 })).toEqual(accepted);
    for (let i = 0; i < 30; i += 1) stepGame(game);
    expect(game.world.characters.fire.x).toBeGreaterThan(spawn);
  });
});

describe('scripts and determinism', () => {
  const busy = () =>
    level({
      paint: [
        { at: [6, 14], tiles: '----' },
        { at: [16, FLOOR_Y], tiles: 'LLWW' },
      ],
      gems: [
        { element: 'fire', at: [9, 12] },
        { element: 'water', at: [11, 15] },
      ],
      devices: [
        { id: 'lever', kind: 'lever', at: [10, 15] },
        { id: 'button', kind: 'button', at: [13, 15] },
      ],
      movers: [
        {
          id: 'lift',
          kind: 'platform',
          size: [2, 1],
          from: [22, 13],
          to: [22, 9],
          speed: 2,
          triggeredBy: ['lever', 'button'],
        },
      ],
    });
  const script: ScriptStep[] = [
    ...holdButtons(COUNTDOWN_STEPS, {}),
    ...holdButtons(40, { fire: BUTTONS.right, water: BUTTONS.right }),
    { fire: BUTTONS.right | BUTTONS.jump, water: BUTTONS.action },
    ...holdButtons(50, { fire: BUTTONS.right, water: BUTTONS.right }),
    ...holdButtons(20, { fire: BUTTONS.left | BUTTONS.action }),
    ...holdButtons(200, { fire: BUTTONS.right, water: BUTTONS.right | BUTTONS.jump }),
  ];

  it('gives the same game for the same script', () => {
    const play = () => {
      const game = newGame([busy()]);
      startLevel(game);
      const events = runScript(game, script);
      return { state: publicStateOf(game), world: game.world, events };
    };
    const first = play();
    expect(first.events.length).toBeGreaterThan(1);
    expect(JSON.stringify(play())).toBe(JSON.stringify(first));
  });

  it('publishes a public state that matches the wire schema at every step', () => {
    const game = newGame([busy()]);
    startLevel(game);
    for (const entry of script) {
      runScript(game, [entry]);
      const parsed = firewaterPublicStateSchema.safeParse(publicStateOf(game));
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });
});
