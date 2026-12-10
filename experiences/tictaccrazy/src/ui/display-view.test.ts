// @vitest-environment happy-dom
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../arena/catalogs.js';
import type { GamePublicState } from '../contracts.js';
import { mountArenaDisplay, renderDisplay, secondsLeft } from './display-view.js';

const t = createTestTranslator('en-GB', catalogs);

const state = (overrides: Partial<GamePublicState> = {}): GamePublicState => ({
  phase: 'lobby',
  size: 4,
  players: [
    { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
    { nickname: 'Bia', side: 'O', online: true, bot: false, level: null },
    { nickname: 'Caio', side: null, online: true, bot: false, level: null },
  ],
  board: Array.from({ length: 16 }, () => null),
  turn: null,
  winner: null,
  mode: 'arena',
  game: 'push',
  vanishing: null,
  blockedEntries: [],
  powers: null,
  arena: { queue: [2], wins: [2, 0, 0], ranking: [{ seat: 0, wins: 2 }], streak: { X: 2, O: 0 } },
  series: null,
  turnSeconds: null,
  moveLimit: null,
  movesLeft: null,
  draw: false,
  endedBy: null,
  pushStyle: 'classic',
  lastMove: null,
  reactions: [],
  startRefusal: null,
  notice: null,
  turnEndsInMs: null,
  ...overrides,
});

function context(join: boolean): ExperienceUiContext<GamePublicState> {
  return {
    role: 'display',
    experienceKey: 'vuoo.tictacarena',
    locale: 'en-GB',
    t,
    configuration: {},
    viewer: { participantId: null, isHost: false },
    join: join ? { url: 'https://vuoo.test/?code=ABC123', publicCode: 'ABC123' } : null,
    getSnapshot: () => ({
      instanceStatus: 'RUNNING',
      connection: 'connected',
      participants: [],
      publicState: null,
      privateState: null,
    }),
    subscribe: () => () => undefined,
    onEvent: () => () => undefined,
    sendCommand: () => Promise.reject(new Error('the big screen sends nothing')),
  } as unknown as ExperienceUiContext<GamePublicState>;
}

const text = (root: HTMLElement, selector: string) =>
  [...root.querySelectorAll(selector)].map((node) => node.textContent);

describe('the Arena big screen', () => {
  beforeEach(() => {
    document.body.replaceChildren();
  });

  it('waits for the first state', () => {
    const root = renderDisplay(document, context(true), null);
    expect(root.textContent).toBe('Waiting for the game to start');
  });

  it('in the lobby shows the large join code with the room code, the teams and the queue', () => {
    const root = renderDisplay(document, context(true), state());
    expect(root.querySelector('.tcd-qr-large svg')).not.toBeNull();
    expect(root.querySelector('.tcd-code')?.textContent).toBe('Room code ABC123');
    expect(text(root, '.tcd-team h2')).toEqual(['Team X', 'Team O']);
    expect(text(root, '.tcd-player-name')).toEqual(['Ana', 'Bia']);
    expect(root.querySelector('.vm-arena-queue')?.textContent).toBe('Waiting for the table: Caio');
    expect(root.querySelector('.tcd-status')?.textContent).toBe('Ready. The host can start.');
  });

  it('in the lobby says why the match cannot start', () => {
    const root = renderDisplay(
      document,
      context(true),
      state({ startRefusal: 'UNBALANCED_SIDES' }),
    );
    expect(root.querySelector('.tcd-status')?.textContent).toBe(
      'Both sides need the same number of players.',
    );
  });

  it('shows no join code when the platform gives none', () => {
    const root = renderDisplay(document, context(false), state());
    expect(root.querySelector('.tcd-qr')).toBeNull();
  });

  it('in a match draws the board, names whose turn it is and keeps a small join code', () => {
    const board = Array.from({ length: 16 }, () => null) as GamePublicState['board'];
    const marks = [...board];
    marks[0] = 'X';
    marks[5] = 'O';
    const root = renderDisplay(
      document,
      context(true),
      state({ phase: 'playing', turn: 1, board: marks, turnEndsInMs: 12_000 }),
    );
    expect(root.querySelectorAll('.tcd-cell')).toHaveLength(16);
    expect(text(root, '.tcd-cell-X')).toEqual(['X']);
    expect(text(root, '.tcd-cell-O')).toEqual(['O']);
    expect(root.querySelector('.tcd-status')?.textContent).toBe("Bia's turn");
    expect(root.querySelector('.tcd-turn-active')?.textContent).toBe('Bia');
    expect(root.querySelector('.tcd-qr-small svg')).not.toBeNull();
    expect(root.querySelector('.tcd-qr-large')).toBeNull();
    expect(text(root, '.tcd-team-X .tcd-fact-streak')).toEqual(['2 in a row']);
    expect(text(root, '.vm-arena-row')).toEqual(['Ana 2 wins']);
  });

  it('after a match highlights the winning cells and says who won', () => {
    const root = renderDisplay(
      document,
      context(true),
      state({ phase: 'finished', winner: { team: 'X', cells: [0, 1, 2, 3] }, turnEndsInMs: 8_000 }),
    );
    expect(root.querySelectorAll('.tcd-cell-win')).toHaveLength(4);
    expect(root.querySelector('.tcd-status')?.textContent).toBe('Team X wins the match!');
  });

  it('after a drawn match says so', () => {
    const root = renderDisplay(
      document,
      context(true),
      state({ phase: 'finished', draw: true, endedBy: 'limit' }),
    );
    expect(root.querySelector('.tcd-status')?.textContent).toBe(
      'Draw! This match is played again.',
    );
  });

  it('never puts player names in the page as markup', () => {
    const root = renderDisplay(
      document,
      context(true),
      state({
        players: [
          {
            nickname: '<img src=x onerror=alert(1)>',
            side: 'X',
            online: true,
            bot: false,
            level: null,
          },
        ],
      }),
    );
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.tcd-player-name')?.textContent).toBe(
      '<img src=x onerror=alert(1)>',
    );
  });

  it('shows the turn countdown in a match and the wait for the next match in the result', () => {
    const playing = renderDisplay(
      document,
      context(true),
      state({ phase: 'playing', turn: 0, turnEndsInMs: 12_300 }),
    );
    expect(playing.querySelector('.tcd-timer')?.textContent).toBe('13 s');
    const finished = renderDisplay(
      document,
      context(true),
      state({ phase: 'finished', winner: { team: 'X', cells: [0, 1, 2, 3] }, turnEndsInMs: 8_000 }),
    );
    expect(finished.querySelector('.tcd-timer')?.textContent).toBe('Next match in 8 s');
  });

  it('has no clock in the lobby', () => {
    const root = renderDisplay(document, context(true), state({ turnEndsInMs: 5_000 }));
    expect(root.querySelector('.tcd-timer')).toBeNull();
  });

  it('counts the seconds left down from the time of publication and stops at zero', () => {
    const playing = state({ phase: 'playing', turn: 0, turnEndsInMs: 10_000 });
    expect(secondsLeft(playing, 0)).toBe(10);
    expect(secondsLeft(playing, 2_500)).toBe(8);
    expect(secondsLeft(playing, 20_000)).toBe(0);
    expect(secondsLeft(state({ phase: 'playing', turnEndsInMs: null }), 0)).toBeNull();
    expect(secondsLeft(state({ turnEndsInMs: 5_000 }), 0)).toBeNull();
  });

  it('puts on each side panel the players with their wins, bots and who is offline', () => {
    const root = renderDisplay(
      document,
      context(true),
      state({
        phase: 'playing',
        turn: 0,
        players: [
          { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
          { nickname: 'Bia', side: 'X', online: false, bot: false, level: null },
          { nickname: 'Robô', side: 'O', online: true, bot: true, level: 'easy' },
          { nickname: 'Caio', side: 'O', online: true, bot: false, level: null },
        ],
        arena: { queue: [], wins: [2, 1, 0, 0], ranking: [], streak: { X: 0, O: 0 } },
      }),
    );
    expect(text(root, '.tcd-team-X .tcd-player-name')).toEqual(['Ana', 'Bia']);
    expect(text(root, '.tcd-team-X .tcd-player-wins')).toEqual(['2 wins', '1 win']);
    expect(text(root, '.tcd-team-X .tcd-badge-off')).toEqual(['offline']);
    expect(text(root, '.tcd-team-O .tcd-player-name')).toEqual(['Robô (bot)', 'Caio']);
    // A bot is never "offline" and nobody with no win gets a badge.
    expect(root.querySelectorAll('.tcd-team-O .tcd-badge')).toHaveLength(0);
  });

  it('counts the marks of each team on the board, and the moves left under a limit', () => {
    const marks = Array.from({ length: 16 }, () => null) as GamePublicState['board'];
    const board = [...marks];
    board[0] = 'X';
    board[1] = 'X';
    board[5] = 'O';
    const root = renderDisplay(
      document,
      context(true),
      state({ phase: 'playing', turn: 0, board, moveLimit: 6, movesLeft: { X: 4, O: 5 } }),
    );
    expect(text(root, '.tcd-team-X .tcd-fact-marks')).toEqual(['2 marks on the board']);
    expect(text(root, '.tcd-team-O .tcd-fact-marks')).toEqual(['1 mark on the board']);
    expect(text(root, '.tcd-team-X .tcd-fact-moves')).toEqual(['4 moves left']);
    expect(text(root, '.tcd-team-O .tcd-fact-moves')).toEqual(['5 moves left']);
  });

  it('says there are no marks or moves left in words, not as zero', () => {
    const root = renderDisplay(
      document,
      context(true),
      state({ phase: 'playing', turn: 0, moveLimit: 6, movesLeft: { X: 0, O: 3 } }),
    );
    expect(text(root, '.tcd-team-X .tcd-fact-marks')).toEqual(['No marks on the board']);
    expect(text(root, '.tcd-team-X .tcd-fact-moves')).toEqual(['No moves left']);
  });

  it('shows no marks or moves line in the lobby, and marks the winning team in the result', () => {
    const lobby = renderDisplay(document, context(true), state());
    expect(lobby.querySelector('.tcd-fact-marks')).toBeNull();
    const result = renderDisplay(
      document,
      context(true),
      state({ phase: 'finished', winner: { team: 'O', cells: [0, 1, 2, 3] } }),
    );
    expect(result.querySelector('.tcd-team-O')?.classList.contains('tcd-team-winner')).toBe(true);
    expect(result.querySelector('.tcd-team-X')?.classList.contains('tcd-team-winner')).toBe(false);
    expect(text(result, '.tcd-badge-win')).toEqual(['Winning']);
  });

  it('has a sound switch only when it is given one, and says its state', () => {
    expect(renderDisplay(document, context(true), state()).querySelector('.tcd-sound')).toBeNull();
    const changes: boolean[] = [];
    const on = renderDisplay(document, context(true), state(), {
      enabled: true,
      onChange: (enabled) => changes.push(enabled),
    });
    const button = on.querySelector<HTMLButtonElement>('.tcd-sound');
    expect(button?.textContent).toBe('Sound: on');
    expect(button?.getAttribute('aria-pressed')).toBe('true');
    button?.click();
    expect(changes).toEqual([false]);
    const off = renderDisplay(document, context(true), state(), {
      enabled: false,
      onChange: () => undefined,
    });
    expect(off.querySelector('.tcd-sound')?.textContent).toBe('Sound: off');
  });
});

describe('the Arena big screen mounted', () => {
  const started: string[] = [];

  class FakeContext {
    currentTime = 0;
    destination = {};
    resume = () => Promise.resolve();
    createGain() {
      return {
        gain: { setValueAtTime: () => undefined, exponentialRampToValueAtTime: () => undefined },
        connect: () => undefined,
      };
    }
    createOscillator() {
      return {
        type: 'sine',
        frequency: {
          setValueAtTime: () => undefined,
          exponentialRampToValueAtTime: () => undefined,
        },
        connect: () => undefined,
        start: () => started.push('note'),
        stop: () => undefined,
      };
    }
  }

  const mounted = (publicState: GamePublicState) => {
    const base = context(true);
    const host = document.createElement('div');
    document.body.append(host);
    const stop = mountArenaDisplay(host, {
      ...base,
      getSnapshot: () => ({ ...base.getSnapshot(), publicState }),
    });
    return { host, stop };
  };

  beforeEach(() => {
    started.length = 0;
    localStorage.clear();
    vi.useFakeTimers();
    Object.defineProperty(window, 'AudioContext', { value: FakeContext, configurable: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(window, 'AudioContext');
    localStorage.clear();
  });

  it('counts the clock down and ticks the last seconds of a move for the whole room', () => {
    const { host, stop } = mounted(state({ phase: 'playing', turn: 0, turnEndsInMs: 4_000 }));
    expect(host.querySelector('.tcd-timer')?.textContent).toBe('4 s');
    vi.advanceTimersByTime(1_000);
    expect(host.querySelector('.tcd-timer')?.textContent).toBe('3 s');
    vi.advanceTimersByTime(3_000);
    // 4, 3, 2 and 1 seconds left: a tick each (four notes), then the two falling notes of the time up, once.
    expect(started).toHaveLength(6);
    vi.advanceTimersByTime(2_000);
    expect(started).toHaveLength(6);
    stop();
  });

  it('is silent with the sound switched off, and the switch is remembered', () => {
    const { host, stop } = mounted(state({ phase: 'playing', turn: 0, turnEndsInMs: 3_000 }));
    host.querySelector<HTMLButtonElement>('.tcd-sound')?.click();
    expect(localStorage.getItem('tictaccrazy.sound')).toBe('false');
    expect(host.querySelector('.tcd-sound')?.textContent).toBe('Sound: off');
    started.length = 0;
    vi.advanceTimersByTime(3_000);
    expect(started).toEqual([]);
    stop();
  });

  it('does not tick in the lobby or in the result', () => {
    const lobby = mounted(state({ turnEndsInMs: 3_000 }));
    const result = mounted(
      state({ phase: 'finished', winner: { team: 'X', cells: [0, 1, 2, 3] }, turnEndsInMs: 3_000 }),
    );
    vi.advanceTimersByTime(4_000);
    expect(started).toEqual([]);
    lobby.stop();
    result.stop();
  });

  it('shows the reactions of the players large, once, tinted with their team, outside the redrawn screen', () => {
    const base = context(true);
    let publicState = state({ phase: 'playing', turn: 0, turnEndsInMs: 20_000 });
    let notify: () => void = () => undefined;
    const host = document.createElement('div');
    document.body.append(host);
    const stop = mountArenaDisplay(host, {
      ...base,
      getSnapshot: () => ({ ...base.getSnapshot(), publicState }),
      subscribe: (listener) => {
        notify = listener;
        return () => undefined;
      },
    });
    expect(host.querySelector('.tcd-reaction-chip')).toBeNull();
    publicState = {
      ...publicState,
      reactions: [{ seat: 1, reaction: 'laugh', n: 1 }],
    };
    notify();
    const chip = host.querySelector('.tcd-reaction-chip');
    expect(chip?.querySelector('.tcd-reaction-emoji')?.textContent).toBe('😂');
    expect(chip?.querySelector('.tcd-reaction-name')?.textContent).toBe('Bia');
    expect(chip?.classList.contains('tcd-reaction-chip-O')).toBe(true);
    // The next state redraws the screen: the same reaction stays one chip, not two.
    notify();
    expect(host.querySelectorAll('.tcd-reaction-chip')).toHaveLength(1);
    stop();
  });
});
