import { type ExperienceCommand } from '@vuoo/experience-sdk';
import { createTestContext } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import {
  gameConfigurationSchema,
  type GamePrivateState,
  type GamePublicState,
} from '../contracts.js';
import { BOT_NAMES } from '../rules/bot.js';
import { createGame } from './game.js';

const ANA = { participantId: 'p-ana', nickname: 'Ana' };
const BIA = { participantId: 'p-bia', nickname: 'Bia' };
const CAIO = { participantId: 'p-caio', nickname: 'Caio' };
const DUDA = { participantId: 'p-duda', nickname: 'Duda' };
const EVA = { participantId: 'p-eva', nickname: 'Eva' };
const FABI = { participantId: 'p-fabi', nickname: 'Fabi' };

let commandCount = 0;
const id = () => `c-${String((commandCount += 1))}`;
const choose = (participantId: string, side: 'X' | 'O'): ExperienceCommand => ({
  type: 'tictaccrazy.side.choose',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { side },
});
const push = (
  participantId: string,
  edge: 'left' | 'right' | 'top' | 'bottom',
  index: number,
): ExperienceCommand => ({
  type: 'tictaccrazy.move.push',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { edge, index },
});
const host = (type: string): ExperienceCommand => ({
  type,
  commandId: id(),
  actor: { role: 'host' },
  payload: {},
});
const start = () => host('tictaccrazy.match.start');
const backToLobby = () => host('tictaccrazy.lobby.return');
const restart = () => host('tictaccrazy.match.restart');
const nextMatch = () => host('tictaccrazy.match.next');
const setPushStyle = (participantId: string, style: 'classic' | 'sliding'): ExperienceCommand => ({
  type: 'tictaccrazy.push.set',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { style },
});
const setMoveLimit = (participantId: string, limit: number | null): ExperienceCommand => ({
  type: 'tictaccrazy.limit.set',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { limit },
});
const setTurnTime = (participantId: string, seconds: 3 | 5 | 8 | 4 | null): ExperienceCommand => ({
  type: 'tictaccrazy.time.set',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { seconds },
});
const botCommand = (participantId: string, type: 'add' | 'remove', side: 'X' | 'O') => ({
  type: `tictaccrazy.bot.${type}`,
  commandId: id(),
  actor: { role: 'participant' as const, participantId },
  payload: { side },
});
const botLevelCommand = (
  participantId: string,
  seat: number,
  level: 'easy' | 'normal' | 'hard',
): ExperienceCommand => ({
  type: 'tictaccrazy.bot.level',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { seat, level },
});
const setGame = (participantId: string, game: 'push' | 'ghost' | 'powers'): ExperienceCommand => ({
  type: 'tictaccrazy.game.set',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { game },
});
const place = (participantId: string, cell: number): ExperienceCommand => ({
  type: 'tictaccrazy.mark.place',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { cell },
});
const react = (participantId: string, reaction: string): ExperienceCommand => ({
  type: 'tictaccrazy.reaction.send',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { reaction },
});
const hint = (participantId: string, payload: object): ExperienceCommand => ({
  type: 'tictaccrazy.hint.set',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload,
});
const power = (participantId: string, payload: object): ExperienceCommand => ({
  type: 'tictaccrazy.power.use',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload,
});
const setSize = (participantId: string, size: 3 | 4 | 5): ExperienceCommand => ({
  type: 'tictaccrazy.size.set',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { size },
});
const setMode = (
  participantId: string,
  mode: 'single' | 'bestOf3' | 'arena',
): ExperienceCommand => ({
  type: 'tictaccrazy.mode.set',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { mode },
});
/** The same command sent as a participant: only the first seat (the game host) may. */
const asPlayer = (participantId: string, type: string): ExperienceCommand => ({
  type,
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: {},
});

/** A manual scheduler: timers only run when the test fires them. */
function manualScheduler() {
  const tasks: { ms: number; run: () => void; cancelled: boolean }[] = [];
  return {
    scheduler: {
      after(ms: number, run: () => void) {
        const task = { ms, run, cancelled: false };
        tasks.push(task);
        return () => {
          task.cancelled = true;
        };
      },
    },
    /** Timers that were set and not cancelled. */
    active: () => tasks.filter((task) => !task.cancelled),
    /** Every timer ever set, in order, including the cancelled ones. */
    all: () => tasks,
    /** Fires the timer in force, as the clock would. */
    async fire() {
      const task = tasks.filter((candidate) => !candidate.cancelled).at(-1);
      if (!task) throw new Error('no active timer');
      task.run();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
}

/** `first` is who the draw picks: 0 gives X, 0.99 gives O. */
async function opened(draw = 0, participants = [ANA, BIA], configuration: object = {}) {
  const clock = { ms: 0 };
  const timers = manualScheduler();
  const game = createGame({
    random: () => draw,
    now: () => clock.ms,
    scheduler: timers.scheduler,
  });
  const { context, recorded } = createTestContext({
    configuration: gameConfigurationSchema.parse({ control: 'players', ...configuration }),
    participants,
  });
  await game.initialize(context);
  await game.start();
  const pub = () => recorded.states.at(-1) as GamePublicState;
  const priv = (participantId: string) =>
    recorded.participantStates.get(participantId)?.at(-1) as GamePrivateState | undefined;
  return { game, recorded, pub, priv, clock, timers };
}

/** Ana on X and Bia on O, match started. With `draw` 0 Ana opens. */
async function playing(draw = 0) {
  const room = await opened(draw);
  await room.game.handleCommand(choose(ANA.participantId, 'X'));
  await room.game.handleCommand(choose(BIA.participantId, 'O'));
  await room.game.handleCommand(start());
  return room;
}

describe('lobby', () => {
  it('publishes the lobby with every participant seated and no side picked', async () => {
    const { pub, priv } = await opened();
    expect(pub()).toMatchObject({
      phase: 'lobby',
      size: 4,
      turn: null,
      winner: null,
      startRefusal: 'NOT_ENOUGH_PLAYERS',
      notice: null,
      turnEndsInMs: null,
      players: [
        { nickname: 'Ana', side: null, online: true },
        { nickname: 'Bia', side: null, online: true },
      ],
    });
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: null, host: true, hint: null });
    expect(priv(BIA.participantId)).toEqual({ index: 1, side: null, host: false, hint: null });
  });

  it('lets a participant pick and change sides and tells the start state', async () => {
    const { game, pub, priv } = await opened();
    await game.handleCommand(choose(ANA.participantId, 'X'));
    expect(pub().players[0]?.side).toBe('X');
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: 'X', host: true, hint: null });
    await game.handleCommand(choose(BIA.participantId, 'X'));
    expect(pub().startRefusal).toBe('NOT_ENOUGH_PLAYERS');
    await game.handleCommand(choose(BIA.participantId, 'O'));
    expect(pub().startRefusal).toBeNull();
  });

  it('lets a third player move to a side that already has two, but blocks the start', async () => {
    const { game, pub } = await opened(0, [ANA, BIA, CAIO]);
    await game.handleCommand(choose(ANA.participantId, 'X'));
    await game.handleCommand(choose(CAIO.participantId, 'X'));
    await game.handleCommand(choose(BIA.participantId, 'O'));
    expect(pub().startRefusal).toBe('UNBALANCED_SIDES');
    await expect(game.handleCommand(start())).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('refuses to start without a player on each side', async () => {
    const { game } = await opened();
    await game.handleCommand(choose(ANA.participantId, 'X'));
    await expect(game.handleCommand(start())).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('seats a newcomer without a side and renumbers when someone leaves', async () => {
    const { game, pub, priv } = await opened();
    await game.participantJoined?.(CAIO);
    expect(pub().players.map((p) => p.nickname)).toEqual(['Ana', 'Bia', 'Caio']);
    expect(priv(CAIO.participantId)).toEqual({ index: 2, side: null, host: false, hint: null });
    await game.participantLeft?.(ANA.participantId);
    expect(pub().players.map((p) => p.nickname)).toEqual(['Bia', 'Caio']);
    expect(priv(CAIO.participantId)).toEqual({ index: 1, side: null, host: false, hint: null });
  });
});

describe('starting a match', () => {
  it('opens with the team the draw picks and emits the event', async () => {
    const x = await playing(0);
    expect(x.pub()).toMatchObject({ phase: 'playing', turn: 0 });
    expect(x.recorded.events.at(-1)).toEqual({
      type: 'tictaccrazy.match.started',
      payload: { first: 'X' },
    });
    const o = await playing(0.99);
    expect(o.pub()).toMatchObject({ phase: 'playing', turn: 1 });
    expect(o.recorded.events.at(-1)).toEqual({
      type: 'tictaccrazy.match.started',
      payload: { first: 'O' },
    });
  });

  it('refuses a second start and a side change while playing', async () => {
    const { game } = await playing();
    await expect(game.handleCommand(start())).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await expect(game.handleCommand(choose(ANA.participantId, 'O'))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('leaves a participant who joins during the match waiting, unable to move or pick a side', async () => {
    const { game, pub, priv } = await playing();
    await game.participantJoined?.(CAIO);
    expect(pub().players[2]).toMatchObject({ nickname: 'Caio', side: null });
    expect(priv(CAIO.participantId)).toEqual({ index: 2, side: null, host: false, hint: null });
    await expect(game.handleCommand(choose(CAIO.participantId, 'X'))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await expect(game.handleCommand(push(CAIO.participantId, 'left', 0))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });
});

describe('moves', () => {
  it('applies the move of the player of the turn, passes the turn and emits it', async () => {
    const { game, pub, recorded } = await playing();
    await game.handleCommand(push(ANA.participantId, 'left', 0));
    expect(pub().board[0]).toBe('X');
    expect(pub().turn).toBe(1);
    expect(pub().lastMove).toEqual({
      team: 'X',
      edge: 'left',
      index: 0,
      fallen: null,
      shifted: false,
      landedAt: 0,
      power: null,
      vanished: null,
    });
    expect(recorded.events.at(-1)).toEqual({
      type: 'tictaccrazy.move.made',
      payload: {
        team: 'X',
        edge: 'left',
        index: 0,
        fallen: null,
        shifted: false,
        landedAt: 0,
        power: null,
        vanished: null,
      },
    });
  });

  it('refuses a move out of turn without changing the state', async () => {
    const { game, pub } = await playing();
    const before = pub();
    await expect(game.handleCommand(push(BIA.participantId, 'left', 0))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    expect(pub()).toBe(before);
  });

  it('refuses a move before the match starts', async () => {
    const { game } = await opened();
    await expect(game.handleCommand(push(ANA.participantId, 'left', 0))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('ends the match with the winner and refuses further moves', async () => {
    const { game, pub } = await playing();
    for (let round = 0; round < 3; round += 1) {
      await game.handleCommand(push(ANA.participantId, round % 2 ? 'right' : 'left', 0));
      await game.handleCommand(push(BIA.participantId, round % 2 ? 'right' : 'left', 1));
    }
    await game.handleCommand(push(ANA.participantId, 'right', 0));
    expect(pub()).toMatchObject({
      phase: 'finished',
      turn: null,
      winner: { team: 'X', cells: [0, 1, 2, 3] },
    });
    await expect(game.handleCommand(push(BIA.participantId, 'left', 1))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });
});

describe('going back to the lobby', () => {
  it('keeps the sides and clears the board', async () => {
    const { game, pub, priv } = await playing();
    await game.handleCommand(push(ANA.participantId, 'left', 0));
    await game.handleCommand(backToLobby());
    expect(pub()).toMatchObject({ phase: 'lobby', turn: null, winner: null, lastMove: null });
    expect(pub().board.every((cell) => cell === null)).toBe(true);
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: 'X', host: true, hint: null });
    expect(pub().startRefusal).toBeNull();
  });

  it('is refused in the lobby', async () => {
    const { game } = await opened();
    await expect(game.handleCommand(backToLobby())).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('happens by itself when a player leaves during the match', async () => {
    const { game, pub } = await playing();
    await game.participantLeft?.(BIA.participantId);
    expect(pub()).toMatchObject({ phase: 'lobby', turn: null });
    expect(pub().players.map((p) => p.nickname)).toEqual(['Ana']);
  });

  it('does not end the match when someone who only waited leaves', async () => {
    const { game, pub } = await playing();
    await game.participantJoined?.(CAIO);
    await game.participantLeft?.(CAIO.participantId);
    expect(pub().phase).toBe('playing');
  });
});

describe('connection', () => {
  it('keeps seat and side across a disconnection and restores the private state', async () => {
    const { game, pub, priv } = await playing();
    await game.participantDisconnected?.(ANA.participantId);
    expect(pub().players[0]).toMatchObject({ side: 'X', online: false });
    await game.participantReconnected?.(ANA);
    expect(pub().players[0]).toMatchObject({ side: 'X', online: true });
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: 'X', host: true, hint: null });
  });

  it('refuses commands after stop', async () => {
    const { game } = await opened();
    await game.stop();
    await expect(game.handleCommand(choose(ANA.participantId, 'X'))).rejects.toMatchObject({
      code: 'EXPERIENCE_NOT_READY',
    });
  });
});

describe('turn timer (20 s per move)', () => {
  it('starts when the match starts: the deadline is published and one timer is set', async () => {
    const { pub, timers } = await playing();
    expect(pub().turnEndsInMs).toBe(20_000);
    expect(timers.active()).toHaveLength(1);
    expect(timers.active()[0]?.ms).toBe(20_000);
  });

  it('publishes the time left at the moment of each publication', async () => {
    const { game, pub, clock } = await playing();
    clock.ms = 5_000;
    await game.participantDisconnected?.(ANA.participantId);
    expect(pub().turnEndsInMs).toBe(15_000);
  });

  it('restarts the 20 s after a move, cancelling the previous timer', async () => {
    const { game, pub, clock, timers } = await playing();
    clock.ms = 12_000;
    await game.handleCommand(push(ANA.participantId, 'left', 0));
    expect(pub().turnEndsInMs).toBe(20_000);
    expect(timers.all()).toHaveLength(2);
    expect(timers.all()[0]?.cancelled).toBe(true);
    expect(timers.active()).toHaveLength(1);
  });

  it('passes the turn without a move when the time runs out', async () => {
    const { game, pub, timers } = await playing();
    await timers.fire();
    expect(pub().turn).toBe(1);
    expect(pub().board.every((cell) => cell === null)).toBe(true);
    expect(pub().turnEndsInMs).toBe(20_000);
    expect(timers.active()).toHaveLength(1);
    // Ana lost her turn: she cannot move now, Bia can.
    await expect(game.handleCommand(push(ANA.participantId, 'left', 0))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await game.handleCommand(push(BIA.participantId, 'left', 0));
    expect(pub().board[0]).toBe('O');
  });

  it('ends the match after three turns lost in a row and goes back to the lobby', async () => {
    const { pub, priv, timers } = await playing();
    await timers.fire();
    await timers.fire();
    expect(pub().phase).toBe('playing');
    await timers.fire();
    expect(pub()).toMatchObject({
      phase: 'lobby',
      turn: null,
      turnEndsInMs: null,
      notice: 'INACTIVITY',
      lastMove: null,
    });
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: 'X', host: true, hint: null });
    expect(timers.active()).toHaveLength(0);
  });

  it('forgives lost turns once somebody moves', async () => {
    const { game, pub, timers } = await playing();
    await timers.fire();
    await timers.fire();
    await game.handleCommand(push(ANA.participantId, 'left', 0));
    await timers.fire();
    await timers.fire();
    expect(pub().phase).toBe('playing');
  });

  it('clears the inactivity notice when the next match starts', async () => {
    const { game, pub, timers } = await playing();
    await timers.fire();
    await timers.fire();
    await timers.fire();
    expect(pub().notice).toBe('INACTIVITY');
    await game.handleCommand(start());
    expect(pub()).toMatchObject({ phase: 'playing', notice: null });
  });

  it('ignores a timer that was cancelled but still fires', async () => {
    const { game, pub, timers } = await playing();
    const stale = timers.all()[0];
    await game.handleCommand(push(ANA.participantId, 'left', 0));
    stale?.run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pub().turn).toBe(1);
    expect(pub().board[0]).toBe('X');
  });

  it('stops counting when the match is won, left, stopped or disposed', async () => {
    const won = await playing();
    for (let round = 0; round < 3; round += 1) {
      await won.game.handleCommand(push(ANA.participantId, round % 2 ? 'right' : 'left', 0));
      await won.game.handleCommand(push(BIA.participantId, round % 2 ? 'right' : 'left', 1));
    }
    await won.game.handleCommand(push(ANA.participantId, 'right', 0));
    expect(won.pub()).toMatchObject({ phase: 'finished', turnEndsInMs: null });
    // Only the result screen timer is left, not a turn timer.
    expect(won.timers.active().map((task) => task.ms)).toEqual([30_000]);

    const back = await playing();
    await back.game.handleCommand(backToLobby());
    expect(back.timers.active()).toHaveLength(0);

    const left = await playing();
    await left.game.participantLeft?.(BIA.participantId);
    expect(left.timers.active()).toHaveLength(0);

    const stopped = await playing();
    await stopped.game.stop();
    expect(stopped.timers.active()).toHaveLength(0);

    const disposed = await playing();
    await disposed.game.dispose();
    expect(disposed.timers.active()).toHaveLength(0);
  });
});

describe('result screen (30 s)', () => {
  async function finished() {
    const room = await playing();
    for (let round = 0; round < 3; round += 1) {
      await room.game.handleCommand(push(ANA.participantId, round % 2 ? 'right' : 'left', 0));
      await room.game.handleCommand(push(BIA.participantId, round % 2 ? 'right' : 'left', 1));
    }
    await room.game.handleCommand(push(ANA.participantId, 'right', 0));
    return room;
  }

  it('goes back to the lobby by itself, keeping the sides, when the host does not', async () => {
    const { pub, priv, timers } = await finished();
    expect(pub().phase).toBe('finished');
    await timers.fire();
    expect(pub()).toMatchObject({ phase: 'lobby', winner: null, lastMove: null, notice: null });
    expect(pub().board.every((cell) => cell === null)).toBe(true);
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: 'X', host: true, hint: null });
    expect(timers.active()).toHaveLength(0);
  });

  it('is cancelled when the host goes back first', async () => {
    const { game, pub, timers } = await finished();
    await game.handleCommand(backToLobby());
    expect(timers.active()).toHaveLength(0);
    await game.handleCommand(start());
    expect(pub().phase).toBe('playing');
    expect(timers.active().map((task) => task.ms)).toEqual([20_000]);
  });

  it('does nothing if it fires after the next match started', async () => {
    const { game, pub, timers } = await finished();
    const stale = timers.all().at(-1);
    await game.handleCommand(backToLobby());
    await game.handleCommand(start());
    stale?.run();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(pub().phase).toBe('playing');
  });
});

describe('the first player is the game host', () => {
  it('marks only the first seat as host in the private state', async () => {
    const { priv } = await opened(0, [ANA, BIA, CAIO]);
    expect(priv(ANA.participantId)?.host).toBe(true);
    expect(priv(BIA.participantId)?.host).toBe(false);
    expect(priv(CAIO.participantId)?.host).toBe(false);
  });

  it('passes the role to the next seat when the host leaves', async () => {
    const { game, priv } = await opened(0, [ANA, BIA, CAIO]);
    await game.participantLeft?.(ANA.participantId);
    expect(priv(BIA.participantId)?.host).toBe(true);
    expect(priv(CAIO.participantId)?.host).toBe(false);
  });

  it('lets the host start the match from their own screen; others and the platform host too, others no', async () => {
    const { game, pub } = await opened();
    await game.handleCommand(choose(ANA.participantId, 'X'));
    await game.handleCommand(choose(BIA.participantId, 'O'));
    await expect(
      game.handleCommand(asPlayer(BIA.participantId, 'tictaccrazy.match.start')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    expect(pub().phase).toBe('lobby');
    await game.handleCommand(asPlayer(ANA.participantId, 'tictaccrazy.match.start'));
    expect(pub().phase).toBe('playing');
  });

  it('keeps the platform host actions working for the creator without a seat', async () => {
    const { game, pub } = await opened();
    await game.handleCommand(choose(ANA.participantId, 'X'));
    await game.handleCommand(choose(BIA.participantId, 'O'));
    await game.handleCommand(start());
    expect(pub().phase).toBe('playing');
  });

  it('lets only the host go back to the lobby', async () => {
    const { game, pub } = await playing();
    await expect(
      game.handleCommand(asPlayer(BIA.participantId, 'tictaccrazy.lobby.return')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    expect(pub().phase).toBe('playing');
    await game.handleCommand(asPlayer(ANA.participantId, 'tictaccrazy.lobby.return'));
    expect(pub().phase).toBe('lobby');
  });
});

describe('restarting the match', () => {
  it('starts a new match with the same sides, a new draw and a fresh board', async () => {
    const { game, pub, recorded, timers } = await playing(0);
    await game.handleCommand(push(ANA.participantId, 'left', 0));
    await game.handleCommand(asPlayer(ANA.participantId, 'tictaccrazy.match.restart'));
    expect(pub()).toMatchObject({
      phase: 'playing',
      turn: 0,
      lastMove: null,
      turnEndsInMs: 20_000,
    });
    expect(pub().board.every((cell) => cell === null)).toBe(true);
    expect(pub().players.map((p) => p.side)).toEqual(['X', 'O']);
    expect(recorded.events.at(-1)).toEqual({
      type: 'tictaccrazy.match.started',
      payload: { first: 'X' },
    });
    expect(timers.active().map((task) => task.ms)).toEqual([20_000]);
  });

  it('works from the final screen too, cancelling the result timer', async () => {
    const room = await playing();
    for (let round = 0; round < 3; round += 1) {
      await room.game.handleCommand(push(ANA.participantId, round % 2 ? 'right' : 'left', 0));
      await room.game.handleCommand(push(BIA.participantId, round % 2 ? 'right' : 'left', 1));
    }
    await room.game.handleCommand(push(ANA.participantId, 'right', 0));
    expect(room.pub().phase).toBe('finished');
    await room.game.handleCommand(restart());
    expect(room.pub()).toMatchObject({ phase: 'playing', winner: null });
    expect(room.timers.active().map((task) => task.ms)).toEqual([20_000]);
  });

  it('is refused in the lobby and to players who are not the host', async () => {
    const lobby = await opened();
    await expect(lobby.game.handleCommand(restart())).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    const { game, pub } = await playing();
    await expect(
      game.handleCommand(asPlayer(BIA.participantId, 'tictaccrazy.match.restart')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    expect(pub().turn).toBe(0);
  });

  it('drops players who left or have no side from the new match without failing', async () => {
    const { game, pub } = await playing();
    await game.participantJoined?.(CAIO);
    await game.handleCommand(restart());
    expect(pub().phase).toBe('playing');
    expect(pub().players[2]).toMatchObject({ nickname: 'Caio', side: null });
  });
});

describe('best of 3', () => {
  /** Ana on X and Bia on O in a best of 3. With `draw` 0 the series opens with X, Ana. */
  async function series(draw = 0) {
    const room = await opened(draw);
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(choose(BIA.participantId, 'O'));
    await room.game.handleCommand(setMode(ANA.participantId, 'bestOf3'));
    await room.game.handleCommand(start());
    return room;
  }

  /** The winner fills row 0; the loser pushes marks that never line up. Whoever opens moves first. */
  async function winMatch(
    room: Awaited<ReturnType<typeof opened>>,
    winner: string,
    loser: string,
    winnerOpens: boolean,
  ) {
    const losing = [
      ['left', 3],
      ['right', 3],
      ['bottom', 1],
      ['right', 2],
    ] as const;
    let won = 0;
    let lost = 0;
    let winnerTurn = winnerOpens;
    while (won < 4) {
      if (winnerTurn) {
        await room.game.handleCommand(push(winner, won % 2 ? 'right' : 'left', 0));
        won += 1;
      } else {
        const [edge, index] = losing[lost] as (typeof losing)[number];
        await room.game.handleCommand(push(loser, edge, index));
        lost += 1;
      }
      winnerTurn = !winnerTurn;
    }
  }

  it('lets the game host pick the mode in the lobby only, and publishes it', async () => {
    const { game, pub } = await opened();
    expect(pub().mode).toBe('single');
    await game.handleCommand(setMode(ANA.participantId, 'bestOf3'));
    expect(pub().mode).toBe('bestOf3');
    await expect(game.handleCommand(setMode(BIA.participantId, 'single'))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await game.handleCommand(choose(ANA.participantId, 'X'));
    await game.handleCommand(choose(BIA.participantId, 'O'));
    await game.handleCommand(start());
    await expect(game.handleCommand(setMode(ANA.participantId, 'single'))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('starts a series at 0 x 0, and a single match has none', async () => {
    const room = await series();
    expect(room.pub().series).toEqual({
      wins: { X: 0, O: 0 },
      played: 0,
      champion: null,
      over: false,
    });
    const single = await playing();
    expect(single.pub().series).toBeNull();
  });

  it('scores a win, waits for the next match and the other team opens it', async () => {
    const room = await series();
    await winMatch(room, ANA.participantId, BIA.participantId, true);
    expect(room.pub()).toMatchObject({
      phase: 'finished',
      winner: { team: 'X' },
      series: { wins: { X: 1, O: 0 }, played: 1, champion: null, over: false },
      turnEndsInMs: 10_000,
    });
    expect(room.timers.active().at(-1)?.ms).toBe(10_000);
    await room.game.handleCommand(nextMatch());
    expect(room.pub()).toMatchObject({
      phase: 'playing',
      winner: null,
      lastMove: null,
      turn: 1,
      series: { wins: { X: 1, O: 0 }, played: 1 },
    });
    expect(room.pub().board.every((cell) => cell === null)).toBe(true);
    expect(room.pub().players.map((player) => player.side)).toEqual(['X', 'O']);
  });

  it('starts the next match by itself when the host does not', async () => {
    const room = await series();
    await winMatch(room, ANA.participantId, BIA.participantId, true);
    await room.timers.fire();
    expect(room.pub()).toMatchObject({ phase: 'playing', turn: 1 });
  });

  it('alternates the opener: the third match is opened by the first team again', async () => {
    const room = await series();
    await winMatch(room, ANA.participantId, BIA.participantId, true);
    await room.game.handleCommand(nextMatch());
    await winMatch(room, BIA.participantId, ANA.participantId, true);
    expect(room.pub().series).toEqual({
      wins: { X: 1, O: 1 },
      played: 2,
      champion: null,
      over: false,
    });
    await room.game.handleCommand(nextMatch());
    expect(room.pub().turn).toBe(0);
  });

  it('ends the series at two wins, then returns to the lobby after the result time', async () => {
    const room = await series();
    await winMatch(room, ANA.participantId, BIA.participantId, true);
    await room.game.handleCommand(nextMatch());
    await winMatch(room, ANA.participantId, BIA.participantId, false);
    expect(room.pub().series).toEqual({
      wins: { X: 2, O: 0 },
      played: 2,
      champion: 'X',
      over: true,
    });
    expect(room.pub().turnEndsInMs).toBeNull();
    expect(room.timers.active().at(-1)?.ms).toBe(30_000);
    await expect(room.game.handleCommand(nextMatch())).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await room.timers.fire();
    expect(room.pub()).toMatchObject({ phase: 'lobby', series: null });
  });

  it('refuses the next match outside a result, and to a player who is not the game host', async () => {
    const room = await series();
    await expect(room.game.handleCommand(nextMatch())).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await winMatch(room, ANA.participantId, BIA.participantId, true);
    await expect(
      room.game.handleCommand(asPlayer(BIA.participantId, 'tictaccrazy.match.next')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    await room.game.handleCommand(asPlayer(ANA.participantId, 'tictaccrazy.match.next'));
    expect(room.pub().phase).toBe('playing');
  });

  it('ends the whole series when a match is abandoned for inactivity', async () => {
    const room = await series();
    await winMatch(room, ANA.participantId, BIA.participantId, true);
    await room.game.handleCommand(nextMatch());
    for (let at = 0; at < 3; at += 1) await room.timers.fire();
    expect(room.pub()).toMatchObject({ phase: 'lobby', series: null, notice: 'INACTIVITY' });
  });

  it('ends the series when a player leaves, and back to the lobby drops it too', async () => {
    const left = await series();
    await winMatch(left, ANA.participantId, BIA.participantId, true);
    await left.game.participantLeft?.(BIA.participantId);
    expect(left.pub()).toMatchObject({ phase: 'lobby', series: null });

    const back = await series();
    await winMatch(back, ANA.participantId, BIA.participantId, true);
    await back.game.handleCommand(backToLobby());
    expect(back.pub()).toMatchObject({ phase: 'lobby', series: null });
  });

  it('restarting during a series starts a fresh one', async () => {
    const room = await series();
    await winMatch(room, ANA.participantId, BIA.participantId, true);
    await room.game.handleCommand(restart());
    expect(room.pub()).toMatchObject({
      phase: 'playing',
      series: { wins: { X: 0, O: 0 }, played: 0 },
    });
  });
});

describe('board size', () => {
  async function sized(size: 3 | 4 | 5) {
    const room = await opened();
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(choose(BIA.participantId, 'O'));
    await room.game.handleCommand(setSize(ANA.participantId, size));
    return room;
  }

  it('defaults to 4 x 4 and lets only the game host pick the size in the lobby', async () => {
    const { game, pub } = await opened();
    expect(pub()).toMatchObject({ size: 4 });
    expect(pub().board).toHaveLength(16);
    await game.handleCommand(setSize(ANA.participantId, 5));
    expect(pub().size).toBe(5);
    expect(pub().board).toHaveLength(25);
    await expect(game.handleCommand(setSize(BIA.participantId, 3))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await game.handleCommand(choose(ANA.participantId, 'X'));
    await game.handleCommand(choose(BIA.participantId, 'O'));
    await game.handleCommand(start());
    await expect(game.handleCommand(setSize(ANA.participantId, 3))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it.each([3, 4, 5] as const)('starts the match on a %i x %i board', async (size) => {
    const room = await sized(size);
    await room.game.handleCommand(start());
    expect(room.pub().size).toBe(size);
    expect(room.pub().board).toHaveLength(size * size);
  });

  it('refuses an entry outside the smaller board', async () => {
    const room = await sized(3);
    await room.game.handleCommand(start());
    await expect(room.game.handleCommand(push(ANA.participantId, 'left', 3))).rejects.toMatchObject(
      { code: 'COMMAND_NOT_ALLOWED' },
    );
    await room.game.handleCommand(push(ANA.participantId, 'left', 2));
    expect(room.pub().lastMove).toMatchObject({ edge: 'left', index: 2 });
  });

  it('wins with three in a row on a 3 x 3 board', async () => {
    const room = await sized(3);
    await room.game.handleCommand(start());
    for (const [mover, edge, index] of [
      [ANA, 'left', 0],
      [BIA, 'left', 2],
      [ANA, 'right', 0],
      [BIA, 'right', 2],
      [ANA, 'left', 0],
    ] as const) {
      await room.game.handleCommand(push(mover.participantId, edge, index));
    }
    expect(room.pub()).toMatchObject({
      phase: 'finished',
      winner: { team: 'X', cells: [0, 1, 2] },
    });
  });

  it('needs five in a row on a 5 x 5 board: four is not enough', async () => {
    const room = await sized(5);
    await room.game.handleCommand(start());
    const answers = [
      ['left', 4],
      ['right', 4],
      ['bottom', 1],
      ['right', 3],
    ] as const;
    for (const [at, [edge, index]] of answers.entries()) {
      await room.game.handleCommand(push(ANA.participantId, at % 2 ? 'right' : 'left', 0));
      await room.game.handleCommand(push(BIA.participantId, edge, index));
    }
    // Row 1 holds four X: the match goes on.
    expect(room.pub().phase).toBe('playing');
    await room.game.handleCommand(push(ANA.participantId, 'right', 0));
    expect(room.pub()).toMatchObject({
      phase: 'finished',
      winner: { team: 'X', cells: [0, 1, 2, 3, 4] },
    });
  });

  it('keeps the size for the whole series and after going back to the lobby', async () => {
    const room = await sized(5);
    await room.game.handleCommand(setMode(ANA.participantId, 'bestOf3'));
    await room.game.handleCommand(start());
    expect(room.pub().size).toBe(5);
    await room.game.handleCommand(backToLobby());
    expect(room.pub()).toMatchObject({ phase: 'lobby', size: 5 });
  });
});

describe('push style', () => {
  async function styled(style: 'classic' | 'sliding') {
    const room = await opened();
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(choose(BIA.participantId, 'O'));
    await room.game.handleCommand(setPushStyle(ANA.participantId, style));
    return room;
  }

  it('defaults to classic and lets only the game host pick it in the lobby', async () => {
    const { game, pub } = await opened();
    expect(pub().pushStyle).toBe('classic');
    await game.handleCommand(setPushStyle(ANA.participantId, 'sliding'));
    expect(pub().pushStyle).toBe('sliding');
    await expect(
      game.handleCommand(setPushStyle(BIA.participantId, 'classic')),
    ).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await game.handleCommand(choose(ANA.participantId, 'X'));
    await game.handleCommand(choose(BIA.participantId, 'O'));
    await game.handleCommand(start());
    await expect(
      game.handleCommand(setPushStyle(ANA.participantId, 'classic')),
    ).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('classic: the mark takes the entry cell', async () => {
    const room = await styled('classic');
    await room.game.handleCommand(start());
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    expect(room.pub().board[0]).toBe('X');
    expect(room.pub().lastMove).toMatchObject({ shifted: false, landedAt: 0 });
  });

  it('sliding: the mark travels to the last free cell and nobody is pushed', async () => {
    const room = await styled('sliding');
    await room.game.handleCommand(start());
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    expect(room.pub().board[3]).toBe('X');
    expect(room.pub().board[0]).toBeNull();
    expect(room.pub().lastMove).toMatchObject({ shifted: false, landedAt: 3 });
    await room.game.handleCommand(push(BIA.participantId, 'left', 0));
    expect(room.pub().board.slice(0, 4)).toEqual([null, null, 'O', 'X']);
    expect(room.pub().lastMove).toMatchObject({ landedAt: 2 });
  });

  it('sliding: a taken entry cell pushes the line like the classic push', async () => {
    const room = await styled('sliding');
    await room.game.handleCommand(start());
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    await room.game.handleCommand(push(BIA.participantId, 'right', 0));
    // X sits on the right end of row 1; O entering from the right finds the entry cell taken and pushes it.
    expect(room.pub().board.slice(0, 4)).toEqual([null, null, 'X', 'O']);
    expect(room.pub().lastMove).toMatchObject({ shifted: true, landedAt: 3 });
  });

  it('keeps the style for the series and after going back to the lobby', async () => {
    const room = await styled('sliding');
    await room.game.handleCommand(setMode(ANA.participantId, 'bestOf3'));
    await room.game.handleCommand(start());
    expect(room.pub().pushStyle).toBe('sliding');
    await room.game.handleCommand(backToLobby());
    expect(room.pub()).toMatchObject({ phase: 'lobby', pushStyle: 'sliding' });
  });
});

describe('move limit', () => {
  type Room = Awaited<ReturnType<typeof opened>>;

  async function limited(limit: number | null, mode: 'single' | 'bestOf3' = 'single') {
    const room = await opened();
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(choose(BIA.participantId, 'O'));
    await room.game.handleCommand(setMoveLimit(ANA.participantId, limit));
    await room.game.handleCommand(setMode(ANA.participantId, mode));
    await room.game.handleCommand(start());
    return room;
  }

  /**
   * Six pushes each, alternating rows 0 and 1 so no team uses an entry three times in a row: X pushes from the left and
   * O from the right, leaving each row at X X O O, never aligned. `lastRow` sends the last push of `second` elsewhere.
   */
  async function playSixEach(room: Room, first: string, second: string, lastRow?: number) {
    for (let at = 0; at < 6; at += 1) {
      await room.game.handleCommand(push(first, 'left', at % 2));
      const row = at === 5 && lastRow !== undefined ? lastRow : at % 2;
      await room.game.handleCommand(push(second, 'right', row));
    }
  }

  it('defaults to no limit and lets only the game host pick it in the lobby', async () => {
    const { game, pub } = await opened();
    expect(pub()).toMatchObject({ moveLimit: null, movesLeft: null });
    await game.handleCommand(setMoveLimit(ANA.participantId, 10));
    expect(pub().moveLimit).toBe(10);
    await expect(game.handleCommand(setMoveLimit(BIA.participantId, 8))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await expect(game.handleCommand(setMoveLimit(ANA.participantId, 7))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await game.handleCommand(setMoveLimit(ANA.participantId, null));
    expect(pub().moveLimit).toBeNull();
  });

  it('refuses to change the limit during a match and keeps it after the lobby', async () => {
    const room = await limited(8);
    await expect(room.game.handleCommand(setMoveLimit(ANA.participantId, 6))).rejects.toMatchObject(
      { code: 'COMMAND_NOT_ALLOWED' },
    );
    await room.game.handleCommand(backToLobby());
    expect(room.pub()).toMatchObject({ phase: 'lobby', moveLimit: 8 });
  });

  it('publishes the moves each team has left and counts each push', async () => {
    const room = await limited(6);
    expect(room.pub().movesLeft).toEqual({ X: 6, O: 6 });
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    expect(room.pub().movesLeft).toEqual({ X: 5, O: 6 });
  });

  it('counts a lost turn as a move of the team', async () => {
    const room = await limited(6);
    await room.timers.fire();
    expect(room.pub().movesLeft).toEqual({ X: 5, O: 6 });
  });

  it('ends the match by the limit when a lost turn uses the last move, and records the series', async () => {
    const room = await limited(6, 'bestOf3');
    // X loses all six turns while O pushes six times (rows 1 and 2 alternate: no entry three times in a row).
    for (let at = 0; at < 6; at += 1) {
      await room.timers.fire();
      expect(room.pub().phase).toBe('playing');
      await room.game.handleCommand(push(BIA.participantId, 'left', at % 2));
    }
    expect(room.pub()).toMatchObject({
      phase: 'finished',
      endedBy: 'limit',
      movesLeft: { X: 0, O: 0 },
      winner: { team: 'O', cells: [] },
      series: { played: 1, wins: { X: 0, O: 1 } },
    });
  });

  it('ends by the limit: more marks win, with no line to show', async () => {
    const room = await limited(6);
    await playSixEach(room, ANA.participantId, BIA.participantId, 2);
    expect(room.pub()).toMatchObject({
      phase: 'finished',
      endedBy: 'limit',
      draw: false,
      winner: { team: 'X', cells: [] },
      movesLeft: { X: 0, O: 0 },
    });
  });

  it('ends in a draw when both teams hold as many marks', async () => {
    const room = await limited(6);
    await playSixEach(room, ANA.participantId, BIA.participantId);
    expect(room.pub()).toMatchObject({
      phase: 'finished',
      endedBy: 'limit',
      draw: true,
      winner: null,
    });
    expect(room.timers.active().at(-1)?.ms).toBe(30_000);
  });

  it('a drawn match of a series replays with the other team opening, up to five matches', async () => {
    const room = await limited(6, 'bestOf3');
    await playSixEach(room, ANA.participantId, BIA.participantId);
    expect(room.pub().series).toMatchObject({ played: 1, wins: { X: 0, O: 0 }, over: false });
    expect(room.timers.active().at(-1)?.ms).toBe(10_000);
    await room.game.handleCommand(nextMatch());
    expect(room.pub()).toMatchObject({ phase: 'playing', turn: 1 });
    await playSixEach(room, BIA.participantId, ANA.participantId);
    for (const [first, second] of [
      [ANA, BIA],
      [BIA, ANA],
    ] as const) {
      await room.game.handleCommand(nextMatch());
      await playSixEach(room, first.participantId, second.participantId);
    }
    expect(room.pub().series).toMatchObject({ played: 4, over: false });
    await room.game.handleCommand(nextMatch());
    await playSixEach(room, ANA.participantId, BIA.participantId);
    expect(room.pub().series).toMatchObject({ played: 5, over: true, champion: null });
    expect(room.timers.active().at(-1)?.ms).toBe(30_000);
  });
});

describe('fast turns', () => {
  async function timed(seconds: 3 | 5 | 8 | null, mode: 'single' | 'bestOf3' = 'single') {
    const room = await opened();
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(choose(BIA.participantId, 'O'));
    await room.game.handleCommand(setTurnTime(ANA.participantId, seconds));
    await room.game.handleCommand(setMode(ANA.participantId, mode));
    await room.game.handleCommand(start());
    return room;
  }

  it('defaults to normal turns and lets only the game host pick the time in the lobby', async () => {
    const { game, pub } = await opened();
    expect(pub().turnSeconds).toBeNull();
    await game.handleCommand(setTurnTime(ANA.participantId, 5));
    expect(pub().turnSeconds).toBe(5);
    await expect(game.handleCommand(setTurnTime(BIA.participantId, 8))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await expect(game.handleCommand(setTurnTime(ANA.participantId, 4))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await game.handleCommand(setTurnTime(ANA.participantId, null));
    expect(pub().turnSeconds).toBeNull();
  });

  it('refuses to change the time during a match and keeps it after the lobby', async () => {
    const room = await timed(3);
    await expect(room.game.handleCommand(setTurnTime(ANA.participantId, 8))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await room.game.handleCommand(backToLobby());
    expect(room.pub()).toMatchObject({ phase: 'lobby', turnSeconds: 3 });
  });

  it('gives each move the picked seconds, on the first turn and after every push', async () => {
    const room = await timed(5);
    expect(room.pub().turnEndsInMs).toBe(5_000);
    expect(room.timers.active().at(-1)?.ms).toBe(5_000);
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    expect(room.pub().turnEndsInMs).toBe(5_000);
    expect(room.timers.active().at(-1)?.ms).toBe(5_000);
  });

  it('a lost fast turn passes the turn and three in a row still end the match', async () => {
    const room = await timed(3);
    await room.timers.fire();
    expect(room.pub().turn).toBe(1);
    await room.timers.fire();
    await room.timers.fire();
    expect(room.pub()).toMatchObject({ phase: 'lobby', notice: 'INACTIVITY' });
  });

  it('applies to every match of a series and combines with a move limit', async () => {
    const room = await opened();
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(choose(BIA.participantId, 'O'));
    await room.game.handleCommand(setTurnTime(ANA.participantId, 8));
    await room.game.handleCommand(setMoveLimit(ANA.participantId, 6));
    await room.game.handleCommand(start());
    expect(room.pub()).toMatchObject({ turnEndsInMs: 8_000, movesLeft: { X: 6, O: 6 } });
  });
});

describe('bots', () => {
  /** Ana alone on X; the game host adds a bot to O. */
  async function withBot(draw = 0) {
    const room = await opened(draw, [ANA]);
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'O'));
    return room;
  }

  it('lets only the game host add a bot, drawn from the names and labelled as a bot', async () => {
    const room = await opened(0, [ANA, BIA]);
    await expect(
      room.game.handleCommand(botCommand(BIA.participantId, 'add', 'O')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'O'));
    const bot = room.pub().players.at(-1);
    expect(bot).toMatchObject({ side: 'O', online: true, bot: true, level: 'normal' });
    expect(BOT_NAMES['en-GB']).toContain(bot?.nickname);
    expect(
      room
        .pub()
        .players.slice(0, 2)
        .every((player) => !player.bot),
    ).toBe(true);
  });

  it('lets the game host pick each bot level in the lobby, only for bots', async () => {
    const room = await withBot();
    const seat = room.pub().players.length - 1;
    await expect(
      room.game.handleCommand(botLevelCommand(ANA.participantId, 0, 'hard')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    await expect(
      room.game.handleCommand(botLevelCommand(ANA.participantId, 9, 'hard')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    await room.game.handleCommand(botLevelCommand(ANA.participantId, seat, 'hard'));
    expect(room.pub().players[seat]).toMatchObject({ bot: true, level: 'hard' });
    expect(room.pub().players[0]?.level).toBeNull();
  });

  it('lets only the game host change a bot level', async () => {
    const room = await opened(0, [ANA, BIA]);
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'O'));
    await expect(
      room.game.handleCommand(botLevelCommand(BIA.participantId, 2, 'easy')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
  });

  it('gives every bot a different name and fills at most two seats per side', async () => {
    const room = await opened(0, [ANA]);
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'X'));
    await expect(
      room.game.handleCommand(botCommand(ANA.participantId, 'add', 'X')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'O'));
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'O'));
    const names = room.pub().players.map((player) => player.nickname);
    expect(new Set(names).size).toBe(names.length);
    expect(room.pub().startRefusal).toBeNull();
  });

  it('removes the last bot of a side and refuses when there is none', async () => {
    const room = await withBot();
    await room.game.handleCommand(botCommand(ANA.participantId, 'remove', 'O'));
    expect(room.pub().players).toHaveLength(1);
    await expect(
      room.game.handleCommand(botCommand(ANA.participantId, 'remove', 'O')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
  });

  it('changes bots only in the lobby', async () => {
    const room = await withBot();
    await room.game.handleCommand(start());
    await expect(
      room.game.handleCommand(botCommand(ANA.participantId, 'add', 'X')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    await expect(
      room.game.handleCommand(botCommand(ANA.participantId, 'remove', 'O')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
  });

  it('needs at least one person on a side, and a bot is never the game host', async () => {
    const room = await opened(0, [ANA]);
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'X'));
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'O'));
    expect(room.pub().startRefusal).toBe('NO_HUMAN_PLAYER');
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    expect(room.pub().startRefusal).toBe('UNBALANCED_SIDES');
    expect(room.priv(ANA.participantId)?.host).toBe(true);
    expect(room.recorded.participantStates.get('bot-1')).toBeUndefined();
  });

  it('plays after a pause of 1 to 2 seconds and passes the turn back', async () => {
    const room = await withBot();
    await room.game.handleCommand(start());
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    expect(room.pub().turn).toBe(1);
    expect(room.timers.active().at(-1)?.ms).toBe(1_000);
    await room.timers.fire();
    expect(room.pub().board.filter((cell) => cell === 'O')).toHaveLength(1);
    expect(room.pub().turn).toBe(0);
    expect(room.pub().turnEndsInMs).toBe(20_000);
  });

  it('can open the match', async () => {
    const room = await withBot(0.99);
    await room.game.handleCommand(start());
    expect(room.pub().turn).toBe(1);
    expect(room.timers.active().at(-1)?.ms).toBeGreaterThanOrEqual(1_000);
    expect(room.timers.active().at(-1)?.ms).toBeLessThan(2_000);
    await room.timers.fire();
    expect(room.pub().board.filter((cell) => cell === 'O')).toHaveLength(1);
    expect(room.pub().turn).toBe(0);
  });

  it('thinks for at most 40% of a fast move', async () => {
    const room = await opened(0.99, [ANA]);
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'O'));
    await room.game.handleCommand(setTurnTime(ANA.participantId, 3));
    await room.game.handleCommand(start());
    expect(room.timers.active().at(-1)?.ms).toBeCloseTo(1_200, 5);
  });

  it('never loses its turn: the pause timer is cancelled when the match ends', async () => {
    const room = await withBot();
    await room.game.handleCommand(start());
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    await room.game.handleCommand(backToLobby());
    expect(room.timers.active()).toHaveLength(0);
  });
});

describe('ghost game', () => {
  /** Ana (X) and Bia (O) on a 3 x 3 board, Ghost picked, and Ana opens. */
  async function ghostRoom(draw = 0, participants = [ANA, BIA]) {
    const room = await opened(draw, participants);
    await room.game.handleCommand(setGame(ANA.participantId, 'ghost'));
    await room.game.handleCommand(setSize(ANA.participantId, 3));
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(choose(BIA.participantId, 'O'));
    await room.game.handleCommand(start());
    return room;
  }

  it('defaults to Push-Push and lets only the game host pick the game in the lobby', async () => {
    const { game, pub } = await opened();
    expect(pub()).toMatchObject({ game: 'push', vanishing: null });
    await game.handleCommand(setGame(ANA.participantId, 'ghost'));
    expect(pub().game).toBe('ghost');
    await expect(game.handleCommand(setGame(BIA.participantId, 'push'))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await game.handleCommand(choose(ANA.participantId, 'X'));
    await game.handleCommand(choose(BIA.participantId, 'O'));
    await game.handleCommand(start());
    await expect(game.handleCommand(setGame(ANA.participantId, 'push'))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('keeps the game for the series and after going back to the lobby', async () => {
    const room = await ghostRoom();
    await room.game.handleCommand(backToLobby());
    expect(room.pub()).toMatchObject({ phase: 'lobby', game: 'ghost' });
  });

  it('places a mark in an empty cell, passes the turn and emits the move without an edge', async () => {
    const room = await ghostRoom();
    await room.game.handleCommand(place(ANA.participantId, 4));
    expect(room.pub().board[4]).toBe('X');
    expect(room.pub().turn).toBe(1);
    expect(room.pub().lastMove).toEqual({
      team: 'X',
      edge: null,
      index: null,
      fallen: null,
      shifted: false,
      landedAt: 4,
      power: null,
      vanished: null,
    });
    expect(room.recorded.events.at(-1)).toMatchObject({ type: 'tictaccrazy.move.made' });
  });

  it('refuses a taken cell, a move out of turn, a cell outside the board and a push', async () => {
    const room = await ghostRoom();
    await room.game.handleCommand(place(ANA.participantId, 4));
    await expect(room.game.handleCommand(place(BIA.participantId, 4))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await expect(room.game.handleCommand(place(ANA.participantId, 0))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await expect(room.game.handleCommand(place(BIA.participantId, 9))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await expect(room.game.handleCommand(push(BIA.participantId, 'left', 0))).rejects.toMatchObject(
      { code: 'COMMAND_NOT_ALLOWED' },
    );
  });

  it('refuses a placement in the push game', async () => {
    const room = await playing();
    await expect(room.game.handleCommand(place(ANA.participantId, 0))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('shows which mark vanishes once the team of the turn holds all its marks, and makes it vanish', async () => {
    const room = await ghostRoom();
    // 3 x 3 keeps four marks: X on 0, 2, 7 and 5, O on 4, 6, 3 and 8, with no line for anyone.
    for (const [id, cell] of [
      [ANA.participantId, 0],
      [BIA.participantId, 4],
      [ANA.participantId, 2],
      [BIA.participantId, 6],
      [ANA.participantId, 7],
      [BIA.participantId, 3],
      [ANA.participantId, 5],
    ] as const) {
      expect(room.pub().vanishing).toBeNull();
      await room.game.handleCommand(place(id, cell));
    }
    // Bia has 3 marks: nothing vanishes for her yet.
    expect(room.pub().vanishing).toBeNull();
    await room.game.handleCommand(place(BIA.participantId, 8));
    // Ana holds 0, 2, 7 and 5: her next mark makes 0 vanish.
    expect(room.pub()).toMatchObject({ turn: 0, vanishing: 0 });
    await room.game.handleCommand(place(ANA.participantId, 1));
    expect(room.pub().board[0]).toBeNull();
    expect(room.pub().board[1]).toBe('X');
    expect(room.pub().lastMove).toMatchObject({ landedAt: 1, vanished: 0 });
    expect(room.pub().vanishing).toBe(4);
  });

  it('wins with a line of marks', async () => {
    const room = await ghostRoom();
    for (const [id, cell] of [
      [ANA.participantId, 0],
      [BIA.participantId, 3],
      [ANA.participantId, 1],
      [BIA.participantId, 4],
      [ANA.participantId, 2],
    ] as const) {
      await room.game.handleCommand(place(id, cell));
    }
    expect(room.pub()).toMatchObject({
      phase: 'finished',
      winner: { team: 'X', cells: [0, 1, 2] },
    });
  });

  it('a bot plays the Ghost game by placing marks', async () => {
    const room = await opened(0, [ANA]);
    await room.game.handleCommand(setGame(ANA.participantId, 'ghost'));
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'O'));
    await room.game.handleCommand(start());
    await room.game.handleCommand(place(ANA.participantId, 0));
    await room.timers.fire();
    expect(room.pub().board.filter((cell) => cell === 'O')).toHaveLength(1);
    expect(room.pub().lastMove).toMatchObject({ edge: null, team: 'O' });
    expect(room.pub().turn).toBe(0);
  });

  it('takes a limit of 2 to 100 in the Ghost game and brings it back to 30 when pushing again', async () => {
    const room = await opened();
    await room.game.handleCommand(setGame(ANA.participantId, 'ghost'));
    await room.game.handleCommand(setMoveLimit(ANA.participantId, 80));
    expect(room.pub().moveLimit).toBe(80);
    await room.game.handleCommand(setMoveLimit(ANA.participantId, 2));
    expect(room.pub().moveLimit).toBe(2);
    await room.game.handleCommand(setMoveLimit(ANA.participantId, 80));
    await room.game.handleCommand(setGame(ANA.participantId, 'push'));
    expect(room.pub().moveLimit).toBe(30);
    await expect(room.game.handleCommand(setMoveLimit(ANA.participantId, 2))).rejects.toMatchObject(
      { code: 'COMMAND_NOT_ALLOWED' },
    );
  });

  it('ends a Ghost match by the limit in a draw when both teams hold as many marks', async () => {
    const room = await opened();
    await room.game.handleCommand(setGame(ANA.participantId, 'ghost'));
    await room.game.handleCommand(setSize(ANA.participantId, 3));
    await room.game.handleCommand(setMoveLimit(ANA.participantId, 2));
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(choose(BIA.participantId, 'O'));
    await room.game.handleCommand(start());
    for (const [id, cell] of [
      [ANA.participantId, 0],
      [BIA.participantId, 4],
      [ANA.participantId, 8],
      [BIA.participantId, 2],
    ] as const) {
      await room.game.handleCommand(place(id, cell));
    }
    expect(room.pub()).toMatchObject({ phase: 'finished', endedBy: 'limit', draw: true });
  });
});

describe('no third move in a row on the same entry', () => {
  it('refuses a team the third push on one entry, publishes it as blocked and frees it after another entry', async () => {
    const { game, pub } = await playing();
    await game.handleCommand(push(ANA.participantId, 'left', 0));
    await game.handleCommand(push(BIA.participantId, 'right', 1));
    await game.handleCommand(push(ANA.participantId, 'left', 0));
    await game.handleCommand(push(BIA.participantId, 'right', 1));
    expect(pub().blockedEntries).toEqual([{ edge: 'left', index: 0 }]);
    await expect(game.handleCommand(push(ANA.participantId, 'left', 0))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    expect(pub().turn).toBe(0);
    await game.handleCommand(push(ANA.participantId, 'left', 1));
    // Now it is O's turn: O pushed right 1 twice, so that one is blocked for O, not left 0.
    expect(pub().blockedEntries).toEqual([{ edge: 'right', index: 1 }]);
  });

  it('publishes no blocked entry in the lobby', async () => {
    const { pub } = await opened();
    expect(pub().blockedEntries).toEqual([]);
  });
});

describe('quick reactions', () => {
  it('publishes the last reaction of each player, in the lobby and in a match', async () => {
    const { game, pub, clock } = await opened();
    expect(pub().reactions).toEqual([]);
    await game.handleCommand(react(ANA.participantId, 'fire'));
    expect(pub().reactions).toEqual([{ seat: 0, reaction: 'fire', n: 1 }]);
    clock.ms += 2_000;
    await game.handleCommand(react(BIA.participantId, 'wow'));
    clock.ms += 2_000;
    await game.handleCommand(react(ANA.participantId, 'laugh'));
    expect(pub().reactions).toEqual([
      { seat: 0, reaction: 'laugh', n: 3 },
      { seat: 1, reaction: 'wow', n: 2 },
    ]);
  });

  it('allows one reaction every 2 seconds per player, and others react meanwhile', async () => {
    const { game, pub, clock } = await opened();
    await game.handleCommand(react(ANA.participantId, 'fire'));
    clock.ms += 1_999;
    await expect(game.handleCommand(react(ANA.participantId, 'wow'))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await game.handleCommand(react(BIA.participantId, 'wow'));
    clock.ms += 1;
    await game.handleCommand(react(ANA.participantId, 'wow'));
    expect(pub().reactions.find((reaction) => reaction.seat === 0)?.reaction).toBe('wow');
  });

  it('does not let a bot react', async () => {
    const room = await opened(0, [ANA]);
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'O'));
    await expect(room.game.handleCommand(react('bot-1', 'fire'))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });
});

describe('hint for the partner', () => {
  const DUDA = { participantId: 'p-duda', nickname: 'Duda' };
  /** Ana and Caio on X, Bia and Duda on O, match started: Ana (X) moves first and Caio is her partner. */
  async function pairs(game: 'push' | 'ghost' = 'push') {
    const room = await opened(0, [ANA, BIA, CAIO, DUDA]);
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(choose(BIA.participantId, 'O'));
    await room.game.handleCommand(choose(CAIO.participantId, 'X'));
    await room.game.handleCommand(choose(DUDA.participantId, 'O'));
    if (game === 'ghost') await room.game.handleCommand(setGame(ANA.participantId, 'ghost'));
    await room.game.handleCommand(start());
    return room;
  }
  const entry = { edge: 'left', index: 2 };

  it('shows the hint to the partner and the one who gave it, never to the rival team', async () => {
    const room = await pairs();
    await room.game.handleCommand(hint(CAIO.participantId, entry));
    expect(room.priv(CAIO.participantId)?.hint).toEqual(entry);
    expect(room.priv(ANA.participantId)?.hint).toEqual(entry);
    expect(room.priv(BIA.participantId)?.hint).toBeNull();
    expect(room.priv(DUDA.participantId)?.hint).toBeNull();
    expect(JSON.stringify(room.pub())).not.toContain('"hint"');
  });

  it('keeps only the last hint, and drops it after 5 seconds', async () => {
    const room = await pairs();
    await room.game.handleCommand(hint(CAIO.participantId, entry));
    await room.game.handleCommand(hint(CAIO.participantId, { edge: 'top', index: 1 }));
    expect(room.priv(ANA.participantId)?.hint).toEqual({ edge: 'top', index: 1 });
    // The hint timer is the last one set.
    expect(room.timers.active().at(-1)?.ms).toBe(5_000);
    await room.timers.fire();
    expect(room.priv(ANA.participantId)?.hint).toBeNull();
    expect(room.priv(CAIO.participantId)?.hint).toBeNull();
  });

  it('goes away when the turn passes', async () => {
    const room = await pairs();
    await room.game.handleCommand(hint(CAIO.participantId, entry));
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    expect(room.priv(ANA.participantId)?.hint).toBeNull();
    expect(room.priv(CAIO.participantId)?.hint).toBeNull();
  });

  it('changes no rule: the mover can push anywhere, and the partner cannot push', async () => {
    const room = await pairs();
    await room.game.handleCommand(hint(CAIO.participantId, entry));
    await expect(
      room.game.handleCommand(push(CAIO.participantId, 'left', 2)),
    ).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await room.game.handleCommand(push(ANA.participantId, 'right', 3));
    expect(room.pub().turn).toBe(1);
  });

  it('refuses a hint from the mover, from the rival team, outside a match and without a partner', async () => {
    const room = await pairs();
    for (const sender of [ANA, BIA, DUDA]) {
      await expect(
        room.game.handleCommand(hint(sender.participantId, entry)),
      ).rejects.toMatchObject({
        code: 'COMMAND_NOT_ALLOWED',
      });
    }
    const lobby = await opened();
    await expect(lobby.game.handleCommand(hint(ANA.participantId, entry))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    const alone = await playing();
    await expect(alone.game.handleCommand(hint(BIA.participantId, entry))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
  });

  it('refuses a hint for a blocked entry, for an entry in the Ghost game and for a taken cell', async () => {
    const room = await pairs();
    // Ana pushes left 0 twice (Bia and Duda answer elsewhere): the third time is blocked for her team.
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    await room.game.handleCommand(push(BIA.participantId, 'right', 3));
    await room.game.handleCommand(push(CAIO.participantId, 'left', 0));
    await room.game.handleCommand(push(DUDA.participantId, 'right', 2));
    await expect(
      room.game.handleCommand(hint(CAIO.participantId, { edge: 'left', index: 0 })),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    await expect(
      room.game.handleCommand(hint(CAIO.participantId, { cell: 3 })),
    ).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });

    const ghost = await pairs('ghost');
    await expect(ghost.game.handleCommand(hint(CAIO.participantId, entry))).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await ghost.game.handleCommand(place(ANA.participantId, 5));
    await ghost.game.handleCommand(place(BIA.participantId, 6));
    await expect(
      ghost.game.handleCommand(hint(ANA.participantId, { cell: 5 })),
    ).rejects.toMatchObject({
      code: 'COMMAND_NOT_ALLOWED',
    });
    await ghost.game.handleCommand(hint(ANA.participantId, { cell: 9 }));
    expect(ghost.priv(CAIO.participantId)?.hint).toEqual({ cell: 9 });
  });
});

describe('powers game', () => {
  /** With `draw` 0 Ana (X) holds Remove and Bia (O) holds Swap. Ana opens. */
  async function powersRoom() {
    const room = await opened(0);
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(choose(BIA.participantId, 'O'));
    await room.game.handleCommand(setGame(ANA.participantId, 'powers'));
    return room;
  }

  it('is picked in the lobby by the game host and publishes no powers until the match starts', async () => {
    const room = await powersRoom();
    expect(room.pub()).toMatchObject({ game: 'powers', powers: null, phase: 'lobby' });
    await expect(room.game.handleCommand(setGame(BIA.participantId, 'push'))).rejects.toMatchObject(
      {
        code: 'COMMAND_NOT_ALLOWED',
      },
    );
  });

  it('draws a different public power for each team at the start of the match', async () => {
    const room = await powersRoom();
    await room.game.handleCommand(start());
    expect(room.pub().powers).toEqual({
      X: { power: 'remove', used: false },
      O: { power: 'swap', used: false },
    });
  });

  it('lets the team use its power once, publishes the move and marks the power used', async () => {
    const room = await powersRoom();
    await room.game.handleCommand(start());
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    // Bia pushes an O; Ana removes it with her power.
    await room.game.handleCommand(push(BIA.participantId, 'right', 0));
    const oCell = room.pub().board.indexOf('O');
    await room.game.handleCommand(power(ANA.participantId, { power: 'remove', cell: oCell }));
    expect(room.pub().board[oCell]).toBeNull();
    expect(room.pub().powers?.X.used).toBe(true);
    expect(room.pub().powers?.O.used).toBe(false);
    expect(room.pub().lastMove).toMatchObject({
      team: 'X',
      power: 'remove',
      edge: null,
      index: null,
    });
    expect(room.recorded.events.at(-1)).toMatchObject({
      type: 'tictaccrazy.move.made',
      payload: { power: 'remove' },
    });
    expect(room.pub().turn).toBe(1);
  });

  it('refuses a second use, another power, a bad target, a player out of turn and other games', async () => {
    const room = await powersRoom();
    await room.game.handleCommand(start());
    const refused = async (who: string, payload: object) => {
      await expect(room.game.handleCommand(power(who, payload))).rejects.toMatchObject({
        code: 'COMMAND_NOT_ALLOWED',
      });
    };
    await refused(ANA.participantId, { power: 'swap', cells: [0, 1] });
    await refused(ANA.participantId, { power: 'remove', cell: 0 });
    await refused(BIA.participantId, { power: 'swap', cells: [0, 1] });
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    await room.game.handleCommand(push(BIA.participantId, 'right', 0));
    const oCell = room.pub().board.indexOf('O');
    await room.game.handleCommand(power(ANA.participantId, { power: 'remove', cell: oCell }));
    await room.game.handleCommand(push(BIA.participantId, 'right', 1));
    await refused(ANA.participantId, { power: 'remove', cell: room.pub().board.indexOf('O') });

    const plain = await playing();
    await expect(
      plain.game.handleCommand(power(ANA.participantId, { power: 'remove', cell: 0 })),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
  });

  it('spends a move of the limit for the power', async () => {
    const room = await powersRoom();
    await room.game.handleCommand(setMoveLimit(ANA.participantId, 6));
    await room.game.handleCommand(start());
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    await room.game.handleCommand(push(BIA.participantId, 'right', 0));
    await room.game.handleCommand(
      power(ANA.participantId, { power: 'remove', cell: room.pub().board.indexOf('O') }),
    );
    expect(room.pub().movesLeft).toEqual({ X: 4, O: 5 });
  });

  it('keeps the blocked entries published in the Powers game, like in the push game', async () => {
    const room = await powersRoom();
    await room.game.handleCommand(start());
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    await room.game.handleCommand(push(BIA.participantId, 'right', 1));
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    await room.game.handleCommand(push(BIA.participantId, 'right', 3));
    expect(room.pub().blockedEntries).toEqual([{ edge: 'left', index: 0 }]);
  });

  it('plays a bot whose team holds the power only when it wins on the spot', async () => {
    const room = await opened(0, [ANA]);
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(botCommand(ANA.participantId, 'add', 'O'));
    await room.game.handleCommand(setGame(ANA.participantId, 'powers'));
    await room.game.handleCommand(start());
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    await room.timers.fire();
    // The bot answered with a normal move: a push, no power on an almost empty board.
    expect(room.pub().lastMove).toMatchObject({ team: 'O', power: null });
    expect(room.pub().powers?.O.used).toBe(false);
  });
});

describe('arena', () => {
  const TABLE = [ANA, BIA, CAIO, DUDA, EVA, FABI];
  const nameOf = (room: Awaited<ReturnType<typeof opened>>, seat: number) =>
    room.pub().players[seat]?.nickname;
  const sidesOf = (room: Awaited<ReturnType<typeof opened>>) =>
    room.pub().players.map((player) => player.side);

  /** Ana and Bia (X) against Caio and Duda (O); Eva and Fabi wait. The draw gives X the opening. */
  async function arena(participants = TABLE) {
    const room = await opened(0, participants);
    await room.game.handleCommand(choose(ANA.participantId, 'X'));
    await room.game.handleCommand(choose(BIA.participantId, 'X'));
    await room.game.handleCommand(choose(CAIO.participantId, 'O'));
    await room.game.handleCommand(choose(DUDA.participantId, 'O'));
    await room.game.handleCommand(setMode(ANA.participantId, 'arena'));
    await room.game.handleCommand(start());
    return room;
  }

  /** Whoever has the turn moves: the winning team fills row 0, the other pushes marks that never line up. */
  async function win(room: Awaited<ReturnType<typeof opened>>, winner: 'X' | 'O') {
    const losing = [
      ['left', 3],
      ['right', 3],
      ['bottom', 1],
      ['right', 2],
    ] as const;
    let won = 0;
    let lost = 0;
    while (room.pub().phase === 'playing') {
      const seat = room.pub().turn as number;
      const mover = room.pub().players[seat];
      const id = TABLE.find((person) => person.nickname === mover?.nickname)
        ?.participantId as string;
      if (mover?.side === winner) {
        await room.game.handleCommand(push(id, won % 2 ? 'right' : 'left', 0));
        won += 1;
      } else {
        const [edge, index] = losing[lost] as (typeof losing)[number];
        await room.game.handleCommand(push(id, edge, index));
        lost += 1;
      }
    }
  }

  it('publishes the arena with the queue, and nothing in the other modes', async () => {
    const room = await arena();
    expect(room.pub().mode).toBe('arena');
    expect(room.pub().arena).toEqual({
      queue: [4, 5],
      wins: [0, 0, 0, 0, 0, 0],
      ranking: [],
      streak: { X: 0, O: 0 },
    });
    const single = await playing();
    expect(single.pub().arena).toBeNull();
  });

  it('shows the people without a side as the queue already in the lobby', async () => {
    const room = await opened(0, TABLE);
    await room.game.handleCommand(setMode(ANA.participantId, 'arena'));
    expect(room.pub().arena?.queue).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('takes the people on the table as the lobby sides and starts the match as usual', async () => {
    const room = await arena();
    expect(room.pub().phase).toBe('playing');
    expect(sidesOf(room)).toEqual(['X', 'X', 'O', 'O', null, null]);
  });

  it('counts the win of each person of the winning team and waits for the next match', async () => {
    const room = await arena();
    await win(room, 'X');
    expect(room.pub().phase).toBe('finished');
    expect(room.pub().arena).toEqual({
      queue: [4, 5],
      wins: [1, 1, 0, 0, 0, 0],
      ranking: [
        { seat: 0, wins: 1 },
        { seat: 1, wins: 1 },
      ],
      streak: { X: 1, O: 0 },
    });
    expect(room.timers.active()).toHaveLength(1);
  });

  it('puts the losing team at the end of the queue and brings the first two in on its side', async () => {
    const room = await arena();
    await win(room, 'X');
    await room.game.handleCommand(nextMatch());
    expect(room.pub().phase).toBe('playing');
    expect(sidesOf(room)).toEqual(['X', 'X', null, null, 'O', 'O']);
    expect(room.pub().arena?.queue).toEqual([2, 3]);
    expect(room.pub().board.every((cell) => cell === null)).toBe(true);
  });

  it('starts the next match by itself when the host does not', async () => {
    const room = await arena();
    await win(room, 'X');
    await room.timers.fire();
    expect(room.pub().phase).toBe('playing');
    expect(sidesOf(room)).toEqual(['X', 'X', null, null, 'O', 'O']);
  });

  it('sends the winning team out too after two matches in a row', async () => {
    const room = await arena();
    await win(room, 'X');
    await room.game.handleCommand(nextMatch());
    await win(room, 'X');
    expect(room.pub().arena?.streak.X).toBe(2);
    await room.game.handleCommand(nextMatch());
    expect(sidesOf(room)).toEqual([null, null, 'O', 'O', 'X', 'X']);
    expect(room.pub().arena?.queue).toEqual([0, 1]);
    expect(room.pub().arena?.streak).toEqual({ X: 0, O: 0 });
    expect(room.pub().arena?.ranking).toEqual([
      { seat: 0, wins: 2 },
      { seat: 1, wins: 2 },
    ]);
  });

  it('plays the same teams again when the queue cannot replace the loser', async () => {
    const room = await arena([ANA, BIA, CAIO, DUDA]);
    await win(room, 'O');
    await room.game.handleCommand(nextMatch());
    expect(sidesOf(room)).toEqual(['X', 'X', 'O', 'O']);
  });

  it('puts a newcomer at the end of the queue, and drops someone who leaves from it', async () => {
    const room = await arena();
    await room.game.participantJoined?.({ participantId: 'p-gabi', nickname: 'Gabi' });
    expect(room.pub().arena?.queue).toEqual([4, 5, 6]);
    await room.game.participantLeft?.(EVA.participantId);
    expect(room.pub().phase).toBe('playing');
    expect(room.pub().arena?.queue.map((seat) => nameOf(room, seat))).toEqual(['Fabi', 'Gabi']);
  });

  it('ends the match and goes back to the lobby when someone at the table leaves', async () => {
    const room = await arena();
    await room.game.participantLeft?.(ANA.participantId);
    expect(room.pub().phase).toBe('lobby');
    expect(room.pub().arena?.queue.length).toBeGreaterThan(0);
  });

  it('keeps the ranking in the lobby after the host goes back, and restarts the table from the sides', async () => {
    const room = await arena();
    await win(room, 'X');
    await room.game.handleCommand(backToLobby());
    expect(room.pub().phase).toBe('lobby');
    expect(room.pub().arena?.ranking).toEqual([
      { seat: 0, wins: 1 },
      { seat: 1, wins: 1 },
    ]);
    await room.game.handleCommand(start());
    await win(room, 'X');
    expect(room.pub().arena?.ranking).toEqual([
      { seat: 0, wins: 2 },
      { seat: 1, wins: 2 },
    ]);
  });

  it('shows at most five people in the ranking', async () => {
    const six = [ANA, BIA, CAIO, DUDA, EVA, FABI];
    const room = await arena(six);
    await win(room, 'X');
    await room.game.handleCommand(nextMatch());
    await win(room, 'O');
    await room.game.handleCommand(nextMatch());
    expect(room.pub().arena?.ranking.length).toBeLessThanOrEqual(5);
  });

  it('has no Powers game: not at the same time as the Arena, in either order', async () => {
    const room = await opened(0, TABLE);
    await room.game.handleCommand(setMode(ANA.participantId, 'arena'));
    await expect(
      room.game.handleCommand({
        type: 'tictaccrazy.game.set',
        commandId: id(),
        actor: { role: 'participant', participantId: ANA.participantId },
        payload: { game: 'powers' },
      }),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    const other = await opened(0, TABLE);
    await other.game.handleCommand({
      type: 'tictaccrazy.game.set',
      commandId: id(),
      actor: { role: 'participant', participantId: ANA.participantId },
      payload: { game: 'powers' },
    });
    await expect(
      other.game.handleCommand(setMode(ANA.participantId, 'arena')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
  });
});

describe('who controls the lobby', () => {
  it('starts the lobby where the room form put it, whoever controls', async () => {
    const { pub } = await opened(0, [ANA, BIA], {
      game: 'ghost',
      mode: 'bestOf3',
      size: '5',
      pushStyle: 'sliding',
      turnTime: '5',
      moveLimit: 20,
    });
    expect(pub()).toMatchObject({ control: 'players', size: 5, moveLimit: 20 });
  });

  it('leaves the match to the room admin by default', async () => {
    const { context, recorded } = createTestContext({
      configuration: gameConfigurationSchema.parse({}),
      participants: [ANA, BIA],
    });
    const game = createGame();
    await game.initialize(context);
    await game.start();
    expect(gameConfigurationSchema.parse({}).control).toBe('admin');
    expect((recorded.states.at(-1) as GamePublicState).control).toBe('admin');
  });

  it('keeps the first seat in control when the room asks for players', async () => {
    const { game, pub, priv } = await opened();
    expect(pub().control).toBe('players');
    expect(priv(ANA.participantId)?.host).toBe(true);
    await game.handleCommand(setGame(ANA.participantId, 'ghost'));
  });

  describe('with the admin in control', () => {
    const admin = { control: 'admin', size: '5', game: 'ghost' };

    it('makes nobody seated the game host and publishes who controls', async () => {
      const { pub, priv } = await opened(0, [ANA, BIA], admin);
      expect(pub()).toMatchObject({ control: 'admin', size: 5 });
      expect(priv(ANA.participantId)?.host).toBe(false);
      expect(priv(BIA.participantId)?.host).toBe(false);
    });

    it('refuses the first seat the rules and the start, and lets the room admin start', async () => {
      const { game, pub } = await opened(0, [ANA, BIA], admin);
      await game.handleCommand(choose(ANA.participantId, 'X'));
      await game.handleCommand(choose(BIA.participantId, 'O'));
      await expect(game.handleCommand(setGame(ANA.participantId, 'push'))).rejects.toMatchObject({
        code: 'COMMAND_NOT_ALLOWED',
      });
      await expect(
        game.handleCommand({
          ...start(),
          actor: { role: 'participant', participantId: ANA.participantId },
        }),
      ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
      expect(pub().phase).toBe('lobby');
      await game.handleCommand(start());
      expect(pub()).toMatchObject({ phase: 'playing', size: 5 });
    });

    it('still lets everyone pick their own side', async () => {
      const { game, pub } = await opened(0, [ANA, BIA], admin);
      await game.handleCommand(choose(BIA.participantId, 'O'));
      expect(pub().players[1]?.side).toBe('O');
    });
  });
});
