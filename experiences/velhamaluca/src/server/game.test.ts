import { type ExperienceCommand } from '@vuoo/experience-sdk';
import { createTestContext } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import type { GamePrivateState, GamePublicState } from '../contracts.js';
import { createGame } from './game.js';

const ANA = { participantId: 'p-ana', nickname: 'Ana' };
const BIA = { participantId: 'p-bia', nickname: 'Bia' };
const CAIO = { participantId: 'p-caio', nickname: 'Caio' };

let commandCount = 0;
const id = () => `c-${String((commandCount += 1))}`;
const choose = (participantId: string, side: 'X' | 'O'): ExperienceCommand => ({
  type: 'velhamaluca.side.choose',
  commandId: id(),
  actor: { role: 'participant', participantId },
  payload: { side },
});
const push = (
  participantId: string,
  edge: 'left' | 'right' | 'top' | 'bottom',
  index: number,
): ExperienceCommand => ({
  type: 'velhamaluca.move.push',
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
const start = () => host('velhamaluca.match.start');
const backToLobby = () => host('velhamaluca.lobby.return');
const restart = () => host('velhamaluca.match.restart');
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
async function opened(draw = 0, participants = [ANA, BIA]) {
  const clock = { ms: 0 };
  const timers = manualScheduler();
  const game = createGame({
    random: () => draw,
    now: () => clock.ms,
    scheduler: timers.scheduler,
  });
  const { context, recorded } = createTestContext({ configuration: {}, participants });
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
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: null, host: true });
    expect(priv(BIA.participantId)).toEqual({ index: 1, side: null, host: false });
  });

  it('lets a participant pick and change sides and tells the start state', async () => {
    const { game, pub, priv } = await opened();
    await game.handleCommand(choose(ANA.participantId, 'X'));
    expect(pub().players[0]?.side).toBe('X');
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: 'X', host: true });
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
    expect(priv(CAIO.participantId)).toEqual({ index: 2, side: null, host: false });
    await game.participantLeft?.(ANA.participantId);
    expect(pub().players.map((p) => p.nickname)).toEqual(['Bia', 'Caio']);
    expect(priv(CAIO.participantId)).toEqual({ index: 1, side: null, host: false });
  });
});

describe('starting a match', () => {
  it('opens with the team the draw picks and emits the event', async () => {
    const x = await playing(0);
    expect(x.pub()).toMatchObject({ phase: 'playing', turn: 0 });
    expect(x.recorded.events.at(-1)).toEqual({
      type: 'velhamaluca.match.started',
      payload: { first: 'X' },
    });
    const o = await playing(0.99);
    expect(o.pub()).toMatchObject({ phase: 'playing', turn: 1 });
    expect(o.recorded.events.at(-1)).toEqual({
      type: 'velhamaluca.match.started',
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
    expect(priv(CAIO.participantId)).toEqual({ index: 2, side: null, host: false });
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
    expect(pub().lastMove).toEqual({ team: 'X', edge: 'left', index: 0, fallen: null });
    expect(recorded.events.at(-1)).toEqual({
      type: 'velhamaluca.move.made',
      payload: { team: 'X', edge: 'left', index: 0, fallen: null },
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
      await game.handleCommand(push(ANA.participantId, 'left', 0));
      await game.handleCommand(push(BIA.participantId, 'left', 1));
    }
    await game.handleCommand(push(ANA.participantId, 'left', 0));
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
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: 'X', host: true });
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
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: 'X', host: true });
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
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: 'X', host: true });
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
      await won.game.handleCommand(push(ANA.participantId, 'left', 0));
      await won.game.handleCommand(push(BIA.participantId, 'left', 1));
    }
    await won.game.handleCommand(push(ANA.participantId, 'left', 0));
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
      await room.game.handleCommand(push(ANA.participantId, 'left', 0));
      await room.game.handleCommand(push(BIA.participantId, 'left', 1));
    }
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
    return room;
  }

  it('goes back to the lobby by itself, keeping the sides, when the host does not', async () => {
    const { pub, priv, timers } = await finished();
    expect(pub().phase).toBe('finished');
    await timers.fire();
    expect(pub()).toMatchObject({ phase: 'lobby', winner: null, lastMove: null, notice: null });
    expect(pub().board.every((cell) => cell === null)).toBe(true);
    expect(priv(ANA.participantId)).toEqual({ index: 0, side: 'X', host: true });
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
      game.handleCommand(asPlayer(BIA.participantId, 'velhamaluca.match.start')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    expect(pub().phase).toBe('lobby');
    await game.handleCommand(asPlayer(ANA.participantId, 'velhamaluca.match.start'));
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
      game.handleCommand(asPlayer(BIA.participantId, 'velhamaluca.lobby.return')),
    ).rejects.toMatchObject({ code: 'COMMAND_NOT_ALLOWED' });
    expect(pub().phase).toBe('playing');
    await game.handleCommand(asPlayer(ANA.participantId, 'velhamaluca.lobby.return'));
    expect(pub().phase).toBe('lobby');
  });
});

describe('restarting the match', () => {
  it('starts a new match with the same sides, a new draw and a fresh board', async () => {
    const { game, pub, recorded, timers } = await playing(0);
    await game.handleCommand(push(ANA.participantId, 'left', 0));
    await game.handleCommand(asPlayer(ANA.participantId, 'velhamaluca.match.restart'));
    expect(pub()).toMatchObject({
      phase: 'playing',
      turn: 0,
      lastMove: null,
      turnEndsInMs: 20_000,
    });
    expect(pub().board.every((cell) => cell === null)).toBe(true);
    expect(pub().players.map((p) => p.side)).toEqual(['X', 'O']);
    expect(recorded.events.at(-1)).toEqual({
      type: 'velhamaluca.match.started',
      payload: { first: 'X' },
    });
    expect(timers.active().map((task) => task.ms)).toEqual([20_000]);
  });

  it('works from the final screen too, cancelling the result timer', async () => {
    const room = await playing();
    for (let round = 0; round < 3; round += 1) {
      await room.game.handleCommand(push(ANA.participantId, 'left', 0));
      await room.game.handleCommand(push(BIA.participantId, 'left', 1));
    }
    await room.game.handleCommand(push(ANA.participantId, 'left', 0));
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
      game.handleCommand(asPlayer(BIA.participantId, 'velhamaluca.match.restart')),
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
