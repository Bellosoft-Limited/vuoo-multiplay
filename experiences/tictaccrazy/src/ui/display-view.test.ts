// @vitest-environment happy-dom
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { catalogs } from '../arena/catalogs.js';
import type { GamePublicState } from '../contracts.js';
import { renderDisplay, secondsLeft } from './display-view.js';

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
  arena: { queue: [2], ranking: [{ seat: 0, wins: 2 }], streak: { X: 2, O: 0 } },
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
    expect(text(root, '.tcd-team li')).toEqual(['Ana', 'Bia']);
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
    expect(text(root, '.tcd-team-X .tcd-muted')).toEqual(['2 in a row']);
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
    expect(root.querySelector('.tcd-team li')?.textContent).toBe('<img src=x onerror=alert(1)>');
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
});
