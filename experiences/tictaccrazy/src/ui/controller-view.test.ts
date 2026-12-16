// @vitest-environment happy-dom
import type {
  ExperienceUiCommandResult,
  ExperienceUiContext,
  ExperienceUiSnapshot,
} from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../catalogs.js';
import type { GamePrivateState, GamePublicState } from '../contracts.js';
import { mountGameController } from './controller-view.js';
import { CSS } from './styles.js';

type Context = ExperienceUiContext<GamePublicState, GamePrivateState>;

const ME = { participantId: 'p-ana', nickname: 'Ana' };
const EMPTY_BOARD = Array.from({ length: 16 }, () => null);

const lobby = (overrides: Partial<GamePublicState> = {}): GamePublicState => ({
  phase: 'lobby',
  control: 'players',
  size: 4,
  players: [
    { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
    { nickname: 'Bia', side: null, online: true, bot: false, level: null },
  ],
  board: EMPTY_BOARD,
  turn: null,
  winner: null,
  mode: 'single',
  game: 'push',
  vanishing: null,
  blockedEntries: [],
  powers: null,
  arena: null,
  reactions: [],
  pushStyle: 'classic',
  series: null,
  turnSeconds: null,
  moveLimit: null,
  movesLeft: null,
  draw: false,
  endedBy: null,
  lastMove: null,
  startRefusal: 'NOT_ENOUGH_PLAYERS',
  notice: null,
  turnEndsInMs: null,
  ...overrides,
});

const playing = (overrides: Partial<GamePublicState> = {}): GamePublicState =>
  lobby({
    phase: 'playing',
    players: [
      { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
      { nickname: 'Bia', side: 'O', online: true, bot: false, level: null },
    ],
    turn: 0,
    startRefusal: null,
    turnEndsInMs: 20_000,
    ...overrides,
  });

function harness(
  viewer: Context['viewer'],
  publicState: GamePublicState,
  privateState: GamePrivateState | null,
) {
  const snapshot: ExperienceUiSnapshot<GamePublicState, GamePrivateState> = {
    instanceStatus: 'RUNNING',
    connection: 'connected',
    participants: [],
    publicState,
    privateState,
  };
  const sendCommand = vi.fn<ExperienceUiContext['sendCommand']>(() =>
    Promise.resolve({ ok: true }),
  );
  const listeners = new Set<() => void>();
  const context: Context = {
    role: 'controller',
    experienceKey: 'vuoo.tictaccrazy',
    locale: 'en-GB',
    t: createTestTranslator('en-GB', catalogs),
    configuration: {},
    ...(viewer.participantId ? { me: ME } : {}),
    viewer,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onEvent: () => () => undefined,
    sendCommand,
  };
  const update = (next: Partial<typeof snapshot>) => {
    Object.assign(snapshot, next);
    listeners.forEach((listener) => {
      listener();
    });
  };
  return { context, sendCommand, update };
}

const player = { participantId: ME.participantId, isHost: false };
const button = (text: string) =>
  [...document.querySelectorAll('button')].find((node) => node.textContent === text);
const edgeButtons = () => [...document.querySelectorAll<HTMLButtonElement>('button[data-edge]')];

afterEach(() => {
  // A confirmation left open by a test keeps a capturing key handler on the document that swallows every key: Escape
  // closes it, so the next test starts with the keys reaching the game.
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  document.body.replaceChildren();
  localStorage.clear();
});

describe('lobby', () => {
  it('shows both sides with their players and no board', () => {
    const { context } = harness(player, lobby(), { index: 0, side: 'X', host: true, hint: null });
    mountGameController(document.body, context);
    const text = document.body.textContent;
    expect(text).toContain('Team X');
    expect(text).toContain('Team O');
    expect(text).toContain('Ana');
    expect(text).toContain('Bia');
    expect(edgeButtons()).toHaveLength(0);
  });

  it('sends only the side it wants to join', () => {
    const { context, sendCommand } = harness(player, lobby(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    const joins = [...document.querySelectorAll('button')].filter(
      (node) => node.textContent === 'Join',
    );
    joins[1]?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.side.choose', { side: 'O' });
  });

  it('groups the lobby in one block that centres itself, and the match screen has none', () => {
    const { context, update } = harness(player, lobby(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    const block = document.querySelector('.vm-lobby');
    expect(block).not.toBeNull();
    expect(block?.textContent).toContain('Team X');
    expect(block?.textContent).toContain('Start match');
    update({ publicState: playing() });
    expect(document.querySelector('.vm-lobby')).toBeNull();
  });

  it('says why the match cannot start and when it can', () => {
    const { context, update } = harness(player, lobby(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain('Each side needs at least one player.');
    update({ publicState: lobby({ startRefusal: 'UNBALANCED_SIDES' }) });
    expect(document.body.textContent).toContain('Both sides need the same number of players.');
    update({ publicState: lobby({ startRefusal: null }) });
    expect(document.body.textContent).toContain('All set!');
  });
});

describe('match', () => {
  it('shows the board with 16 entries, 4 on each edge, and the marks from the server', () => {
    const board = [...EMPTY_BOARD];
    board[0] = 'X' as never;
    board[5] = 'O' as never;
    const { context } = harness(player, playing({ board }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    expect(edgeButtons()).toHaveLength(16);
    for (const edge of ['left', 'right', 'top', 'bottom']) {
      expect(edgeButtons().filter((node) => node.dataset.edge === edge)).toHaveLength(4);
    }
    expect(document.querySelectorAll('[data-cell]')).toHaveLength(16);
    expect(document.querySelector('[data-cell="0"]')?.textContent).toBe('X');
    expect(document.querySelector('[data-cell="5"]')?.textContent).toBe('O');
    expect(document.querySelector('[data-cell="1"]')?.textContent).toBe('');
  });

  it('on my turn, sends only the edge and the line of the pushed entry', () => {
    const { context, sendCommand } = harness(player, playing(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain('Your turn');
    const entry = edgeButtons().find(
      (node) => node.dataset.edge === 'top' && node.dataset.index === '2',
    );
    expect(entry?.disabled).toBe(false);
    entry?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.move.push', { edge: 'top', index: 2 });
  });

  it('out of turn, shows whose turn it is and disables every entry', () => {
    const { context, sendCommand } = harness(player, playing({ turn: 1 }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain("Bia's turn");
    expect(edgeButtons().every((node) => node.disabled)).toBe(true);
    edgeButtons()[0]?.click();
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it('a participant without a side waits for the next match and cannot move', () => {
    const state = playing({
      players: [
        { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
        { nickname: 'Bia', side: 'O', online: true, bot: false, level: null },
        { nickname: 'Caio', side: null, online: true, bot: false, level: null },
      ],
    });
    const { context } = harness({ participantId: 'p-caio', isHost: false }, state, {
      index: 2,
      side: null,
      host: false,
      hint: null,
    });
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain('Waiting for the next match');
    expect(edgeButtons().every((node) => node.disabled)).toBe(true);
  });

  it('on the final screen, announces the winning team and marks the winning cells', () => {
    const state = playing({
      phase: 'finished',
      turn: null,
      winner: { team: 'X', cells: [0, 1, 2, 3] },
    });
    const { context } = harness(player, state, { index: 0, side: 'X', host: true, hint: null });
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain('Team X wins!');
    expect(document.querySelectorAll('[data-cell].vm-win')).toHaveLength(4);
    expect(edgeButtons().every((node) => node.disabled)).toBe(true);
  });

  it('updates when the state changes', () => {
    const { context, update } = harness(player, lobby(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    update({ publicState: playing() });
    expect(edgeButtons()).toHaveLength(16);
  });
});

describe('choosing the move with mouse or keyboard', () => {
  const press = (key: string, init: KeyboardEventInit = {}) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key, ...init }));
  };
  const entry = (edge: string, index: number) =>
    document.querySelector<HTMLButtonElement>(
      `button[data-edge="${edge}"][data-index="${String(index)}"]`,
    );
  const selected = () => document.querySelectorAll('button.vm-selected');

  it('the arrow keys move a mark of my side along the entries and Enter confirms', () => {
    const { context, sendCommand } = harness(player, playing(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    expect(selected()).toHaveLength(0);
    press('ArrowRight');
    expect(selected()).toHaveLength(1);
    expect(entry('top', 0)?.classList.contains('vm-selected')).toBe(true);
    expect(entry('top', 0)?.querySelector('.vm-edge-mark')?.textContent).toBe('X');
    press('ArrowRight');
    expect(entry('top', 1)?.classList.contains('vm-selected')).toBe(true);
    expect(entry('top', 0)?.classList.contains('vm-selected')).toBe(false);
    expect(entry('top', 0)?.querySelector('.vm-edge-mark')?.textContent).not.toBe('X');
    press('Enter');
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.move.push', { edge: 'top', index: 1 });
  });

  it('shows the mark of the team of the player, not always X', () => {
    const state = playing({ turn: 1 });
    const { context } = harness({ participantId: 'p-bia', isHost: false }, state, {
      index: 1,
      side: 'O',
      host: false,
      hint: null,
    });
    mountGameController(document.body, context);
    press('ArrowLeft');
    expect(entry('top', 0)?.querySelector('.vm-edge-mark')?.textContent).toBe('O');
  });

  it('Enter does nothing until something is selected', () => {
    const { context, sendCommand } = harness(player, playing(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    press('Enter');
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it('the cursor over an entry selects it and the click confirms', () => {
    const { context, sendCommand } = harness(player, playing(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    const target = entry('left', 2);
    target?.dispatchEvent(new Event('pointerenter'));
    expect(target?.classList.contains('vm-selected')).toBe(true);
    expect(target?.querySelector('.vm-edge-mark')?.textContent).toBe('X');
    target?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.move.push', { edge: 'left', index: 2 });
  });

  it('highlights the row or column the selected entry pushes', () => {
    const { context } = harness(player, playing(), { index: 0, side: 'X', host: true, hint: null });
    mountGameController(document.body, context);
    entry('left', 2)?.dispatchEvent(new Event('pointerenter'));
    const lit = [...document.querySelectorAll('[data-cell].vm-line')].map(
      (n) => (n as HTMLElement).dataset['cell'],
    );
    expect(lit).toEqual(['8', '9', '10', '11']);
    entry('top', 1)?.dispatchEvent(new Event('pointerenter'));
    const column = [...document.querySelectorAll('[data-cell].vm-line')].map(
      (n) => (n as HTMLElement).dataset['cell'],
    );
    expect(column).toEqual(['1', '5', '9', '13']);
  });

  it('ignores the keys out of turn, with a modifier, and after unmounting', () => {
    const out = harness(player, playing({ turn: 1 }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, out.context);
    press('ArrowRight');
    press('Enter');
    expect(selected()).toHaveLength(0);
    expect(out.sendCommand).not.toHaveBeenCalled();
    document.body.replaceChildren();

    const mine = harness(player, playing(), { index: 0, side: 'X', host: true, hint: null });
    const unmount = mountGameController(document.body, mine.context);
    press('ArrowRight', { ctrlKey: true });
    expect(selected()).toHaveLength(0);
    press('ArrowRight');
    unmount();
    press('Enter');
    expect(mine.sendCommand).not.toHaveBeenCalled();
  });

  it('clears the selection when the turn passes', () => {
    const { context, update } = harness(player, playing(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    press('ArrowRight');
    update({ publicState: playing({ turn: 1 }) });
    expect(selected()).toHaveLength(0);
    expect(document.querySelectorAll('[data-cell].vm-line')).toHaveLength(0);
  });
});

describe('slide animation', () => {
  const slid = () =>
    [...document.querySelectorAll('[data-cell]')]
      .filter((node) => [...node.classList].some((name) => name.startsWith('vm-slide-')))
      .map((node) => (node as HTMLElement).dataset['cell']);
  const move = {
    team: 'X',
    edge: 'left',
    index: 1,
    fallen: null,
    shifted: true,
    landedAt: 4,
    power: null,
    vanished: null,
  } as const;

  it('slides the pushed row when a new move arrives', () => {
    const { context, update } = harness(player, playing(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    expect(slid()).toEqual([]);
    update({ publicState: playing({ turn: 1, lastMove: move }) });
    expect(slid()).toEqual(['4', '5', '6', '7']);
    expect(document.querySelector('[data-cell="4"]')?.classList.contains('vm-slide-left')).toBe(
      true,
    );
  });

  it('slides the pushed column from the edge it entered', () => {
    const { context, update } = harness(player, playing(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    update({
      publicState: playing({
        turn: 1,
        lastMove: {
          team: 'X',
          edge: 'bottom',
          index: 2,
          fallen: null,
          shifted: true,
          landedAt: 14,
          power: null,
          vanished: null,
        },
      }),
    });
    expect(slid()).toEqual(['2', '6', '10', '14']);
    expect(document.querySelector('[data-cell="2"]')?.classList.contains('vm-slide-bottom')).toBe(
      true,
    );
  });

  it('does not replay on the first render nor when the same move is shown again', () => {
    const state = playing({ turn: 1, lastMove: move });
    const { context, update } = harness(player, state, {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    expect(slid()).toEqual([]);
    update({ publicState: playing({ turn: 1, lastMove: { ...move } }) });
    expect(slid()).toEqual([]);
  });
});

describe('the game host controls the match', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const guestPrivate: GamePrivateState = { index: 1, side: 'O', host: false, hint: null };
  const guest = { participantId: 'p-bia', isHost: false };
  const dialog = () => document.querySelector('[role="alertdialog"]');
  const dialogButton = (text: string) =>
    [...(dialog()?.querySelectorAll('button') ?? [])].find((node) => node.textContent === text);
  /** The dialog answers through a promise: let it settle. */
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  it('shows Start match to the host only, disabled until the sides allow it', () => {
    const { context, sendCommand, update } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    const startButton = button('Start match') as HTMLButtonElement;
    expect(startButton.disabled).toBe(true);
    update({ publicState: lobby({ startRefusal: null }) });
    const ready = button('Start match') as HTMLButtonElement;
    expect(ready.disabled).toBe(false);
    ready.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.match.start', {});

    document.body.replaceChildren();
    const other = harness(guest, lobby({ startRefusal: null }), guestPrivate);
    mountGameController(document.body, other.context);
    expect(button('Start match')).toBeUndefined();
  });

  it('marks the host in the lobby', () => {
    const { context } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain('Ana (you) (host)');
  });

  it('asks in our own dialog and sends the command only after confirming', async () => {
    const { context, sendCommand } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    button('Restart match')?.click();
    expect(dialog()?.textContent).toContain('Restart the match?');
    expect(sendCommand).not.toHaveBeenCalled();
    dialogButton('Restart match')?.click();
    await settle();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.match.restart', {});
    expect(dialog()).toBeNull();
    button('Back to the lobby')?.click();
    expect(dialog()?.textContent).toContain('Go back to the lobby?');
    dialogButton('Back to the lobby')?.click();
    await settle();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.lobby.return', {});
  });

  it('does nothing when the host cancels, presses Escape or clicks outside', async () => {
    const { context, sendCommand } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    button('Restart match')?.click();
    dialogButton('Cancel')?.click();
    await settle();
    button('Restart match')?.click();
    window.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await settle();
    button('Back to the lobby')?.click();
    (document.querySelector('.vm-dialog-backdrop') as HTMLElement).click();
    await settle();
    expect(dialog()).toBeNull();
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it('focuses the safe answer and keeps the board keys from acting behind the dialog', () => {
    const { context, sendCommand } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    edgeButtons()[0]?.dispatchEvent(new Event('pointerenter'));
    button('Restart match')?.click();
    expect(document.activeElement?.textContent).toBe('Cancel');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(sendCommand).not.toHaveBeenCalledWith('tictaccrazy.push', expect.anything());
  });

  it('survives a new state while open and closes on unmount', () => {
    const { context, update } = harness(player, playing(), hostPrivate);
    const unmount = mountGameController(document.body, context);
    button('Restart match')?.click();
    update({ publicState: playing({ turn: 1 }) });
    expect(dialog()).not.toBeNull();
    unmount();
    expect(dialog()).toBeNull();
  });

  it('also on the final screen, and never for the other players', () => {
    const finished = playing({
      phase: 'finished',
      turn: null,
      winner: { team: 'X', cells: [0, 1, 2, 3] },
    });
    const host = harness(player, finished, hostPrivate);
    mountGameController(document.body, host.context);
    expect(button('Restart match')).toBeDefined();
    document.body.replaceChildren();
    const other = harness(guest, finished, guestPrivate);
    mountGameController(document.body, other.context);
    expect(button('Restart match')).toBeUndefined();
    expect(button('Back to the lobby')).toBeUndefined();
  });
});

describe('the space bar confirms the move', () => {
  it('pushes the selected entry like Enter', () => {
    const { context, sendCommand } = harness(player, playing(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.move.push', { edge: 'top', index: 0 });
  });

  it('does nothing without a selection', () => {
    const { context, sendCommand } = harness(player, playing(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(sendCommand).not.toHaveBeenCalled();
  });
});

describe('turn timer', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts down the seconds left from the time the server published', () => {
    vi.useFakeTimers();
    const { context } = harness(player, playing({ turnEndsInMs: 20_000 }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    expect(document.querySelector('[role="timer"]')?.textContent).toBe('20 s');
    vi.advanceTimersByTime(5_000);
    expect(document.querySelector('[role="timer"]')?.textContent).toBe('15 s');
  });

  it('restarts from the new value when the state changes', () => {
    vi.useFakeTimers();
    const { context, update } = harness(player, playing({ turnEndsInMs: 20_000 }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    vi.advanceTimersByTime(8_000);
    update({ publicState: playing({ turn: 1, turnEndsInMs: 20_000 }) });
    expect(document.querySelector('[role="timer"]')?.textContent).toBe('20 s');
  });

  it('never shows less than zero and has no timer outside a match', () => {
    vi.useFakeTimers();
    const { context, update } = harness(player, playing({ turnEndsInMs: 1_000 }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    vi.advanceTimersByTime(5_000);
    expect(document.querySelector('[role="timer"]')?.textContent).toBe('0 s');
    update({ publicState: lobby() });
    expect(document.querySelector('[role="timer"]')).toBeNull();
  });

  it('turns urgent from 6 seconds left and not before', () => {
    vi.useFakeTimers();
    const { context } = harness(player, playing({ turnEndsInMs: 8_000 }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    const timer = () => document.querySelector('[role="timer"]');
    expect(timer()?.classList.contains('vm-timer-urgent')).toBe(false);
    vi.advanceTimersByTime(1_900);
    expect(timer()?.textContent).toBe('7 s');
    expect(timer()?.classList.contains('vm-timer-urgent')).toBe(false);
    vi.advanceTimersByTime(1_000);
    expect(timer()?.textContent).toBe('6 s');
    expect(timer()?.classList.contains('vm-timer-urgent')).toBe(true);
  });

  it('starts urgent when the state already has 6 seconds or less', () => {
    const { context } = harness(player, playing({ turnEndsInMs: 3_000 }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    expect(document.querySelector('[role="timer"]')?.classList.contains('vm-timer-urgent')).toBe(
      true,
    );
  });

  it('stops ticking after unmount', () => {
    vi.useFakeTimers();
    const { context } = harness(player, playing(), { index: 0, side: 'X', host: true, hint: null });
    const unmount = mountGameController(document.body, context);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('inactivity notice', () => {
  it('tells the lobby that the last match ended by inactivity', () => {
    const { context } = harness(player, lobby({ notice: 'INACTIVITY' }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain(
      'The match ended: three turns in a row ran out of time.',
    );
  });

  it('shows no notice otherwise', () => {
    const { context } = harness(player, lobby(), { index: 0, side: 'X', host: true, hint: null });
    mountGameController(document.body, context);
    expect(document.body.textContent).not.toContain('ran out of time');
  });
});

describe('host mode', () => {
  it('without a seat, explains how to join and offers no entries to push', () => {
    const { context } = harness({ participantId: null, isHost: true }, playing(), null);
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain('You are hosting.');
    expect(edgeButtons().every((node) => node.disabled)).toBe(true);
    expect(button('Join')).toBeUndefined();
  });
});

describe('lifecycle', () => {
  it('unmounts cleanly', () => {
    const { context } = harness(player, lobby(), { index: 0, side: 'X', host: true, hint: null });
    const unmount = mountGameController(document.body, context);
    unmount();
    expect(document.body.children).toHaveLength(0);
  });
});

describe('identity of the screen', () => {
  const rootClass = () =>
    document.querySelector('[data-testid="tictaccrazy-controller"]')?.className;

  it('accents the screen with the colour of my side', () => {
    const { context } = harness(player, playing(), { index: 0, side: 'X', host: true, hint: null });
    mountGameController(document.body, context);
    expect(rootClass()).toContain('vm-me-X');
  });

  it('follows my side when I change it', () => {
    const { context, update } = harness(player, lobby(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    update({ privateState: { index: 0, side: 'O', host: true, hint: null } });
    expect(rootClass()).toContain('vm-me-O');
    expect(rootClass()).not.toContain('vm-me-X');
  });

  it('stays neutral without a side', () => {
    const { context } = harness(player, lobby(), { index: 1, side: null, host: false, hint: null });
    mountGameController(document.body, context);
    expect(rootClass()).not.toContain('vm-me-');
  });
});

describe('arrival of a new mark', () => {
  const popped = () =>
    [...document.querySelectorAll('.vm-new')].map((node) => (node as HTMLElement).dataset['cell']);

  it.each([
    ['left', 1, ['4']],
    ['right', 1, ['7']],
    ['top', 2, ['2']],
    ['bottom', 2, ['14']],
  ] as const)('pops only the cell at the %s entry', (edge, index, expected) => {
    const { context, update } = harness(player, playing(), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    update({
      publicState: playing({
        turn: 1,
        lastMove: {
          team: 'X',
          edge,
          index,
          fallen: null,
          shifted: false,
          landedAt: Number(expected[0]),
          power: null,
          vanished: null,
        },
      }),
    });
    expect(popped()).toEqual(expected);
  });
});

describe('move preview', () => {
  const cell = (at: number) => document.querySelector<HTMLElement>(`[data-cell="${String(at)}"]`);
  const entry = (edge: string, index: number) =>
    edgeButtons().find(
      (node) => node.dataset['edge'] === edge && node.dataset['index'] === String(index),
    );

  it.each([
    ['left', 1, 4],
    ['right', 1, 7],
    ['top', 2, 2],
    ['bottom', 2, 14],
  ])('shows a faded mark of my side where the %s entry %i lands', (edge, index, landing) => {
    const { context } = harness(player, playing(), { index: 0, side: 'X', host: true, hint: null });
    mountGameController(document.body, context);
    entry(edge, index)?.dispatchEvent(new Event('pointerenter'));
    expect(cell(landing)?.textContent).toBe('X');
    expect(cell(landing)?.classList.contains('vm-preview-X')).toBe(true);
    expect(document.querySelectorAll('.vm-preview-X')).toHaveLength(1);
  });

  it('uses the mark of the O side and moves with the selection', () => {
    const { context } = harness(player, playing({ turn: 1 }), {
      index: 1,
      side: 'O',
      host: false,
      hint: null,
    });
    mountGameController(document.body, {
      ...context,
      viewer: { participantId: 'p-bia', isHost: false },
    });
    entry('left', 0)?.dispatchEvent(new Event('pointerenter'));
    expect(cell(0)?.classList.contains('vm-preview-O')).toBe(true);
    entry('left', 2)?.dispatchEvent(new Event('pointerenter'));
    expect(cell(0)?.classList.contains('vm-preview-O')).toBe(false);
    expect(cell(0)?.textContent).toBe('');
    expect(cell(8)?.textContent).toBe('O');
  });

  it('shows where the marks already in the line go: the empty cell absorbs the push', () => {
    const board = [...EMPTY_BOARD] as GamePublicState['board'];
    board[4] = 'O';
    const { context } = harness(player, playing({ board }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    entry('left', 1)?.dispatchEvent(new Event('pointerenter'));
    // Row 1 is `O . . .`; X pushes from the left: `X O . .`.
    expect(cell(4)?.textContent).toBe('X');
    expect(cell(4)?.classList.contains('vm-preview-X')).toBe(true);
    expect(cell(5)?.textContent).toBe('O');
    expect(cell(5)?.classList.contains('vm-preview-O')).toBe(true);
    expect(cell(6)?.textContent).toBe('');
    entry('left', 2)?.dispatchEvent(new Event('pointerenter'));
    expect(cell(4)?.textContent).toBe('O');
    expect(cell(5)?.textContent).toBe('');
    expect(document.querySelectorAll('[class*="vm-preview-O"]')).toHaveLength(0);
  });

  it('leaves unchanged cells as they are and shifts a full line', () => {
    const board = [...EMPTY_BOARD] as GamePublicState['board'];
    board.splice(4, 4, 'O', 'X', 'O', 'X');
    const { context } = harness(player, playing({ board }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    entry('left', 1)?.dispatchEvent(new Event('pointerenter'));
    // `O X O X` pushed by X from the left becomes `X O X O`: every cell changes, the last X falls.
    expect([4, 5, 6, 7].map((at) => cell(at)?.textContent)).toEqual(['X', 'O', 'X', 'O']);
    expect(document.querySelectorAll('.vm-preview-X, .vm-preview-O')).toHaveLength(4);
    entry('right', 1)?.dispatchEvent(new Event('pointerenter'));
    // From the right: `X O X X`... the first O falls and the line shifts left.
    expect([4, 5, 6, 7].map((at) => cell(at)?.textContent)).toEqual(['X', 'O', 'X', 'X']);
    expect(cell(7)?.classList.contains('vm-preview-X')).toBe(false);
  });

  it('drops the preview when the cursor leaves the entry it selected', () => {
    const { context } = harness(player, playing(), { index: 0, side: 'X', host: true, hint: null });
    mountGameController(document.body, context);
    entry('left', 1)?.dispatchEvent(new Event('pointerenter'));
    entry('left', 2)?.dispatchEvent(new Event('pointerleave'));
    expect(document.querySelectorAll('.vm-preview-X')).toHaveLength(1);
    entry('left', 1)?.dispatchEvent(new Event('pointerleave'));
    expect(document.querySelectorAll('[class*="vm-preview"]')).toHaveLength(0);
    expect(cell(4)?.textContent).toBe('');
  });

  it('shows nothing when it is not my turn', () => {
    const { context } = harness(player, playing({ turn: 1 }), {
      index: 0,
      side: 'X',
      host: true,
      hint: null,
    });
    mountGameController(document.body, context);
    entry('left', 1)?.dispatchEvent(new Event('pointerenter'));
    expect(document.querySelectorAll('[class*="vm-preview"]')).toHaveLength(0);
  });
});

describe('best of 3', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const guestPrivate: GamePrivateState = { index: 1, side: 'O', host: false, hint: null };
  const guest = { participantId: 'p-bia', isHost: false };
  const between = (overrides: Partial<GamePublicState> = {}) =>
    playing({
      phase: 'finished',
      mode: 'bestOf3',
      turn: null,
      winner: { team: 'X', cells: [0, 1, 2, 3] },
      series: { wins: { X: 1, O: 0 }, played: 1, champion: null, over: false },
      turnEndsInMs: 10_000,
      ...overrides,
    });
  const text = () => document.body.textContent;

  it('lets the game host pick the mode and shows the pick to the others', () => {
    const { context, sendCommand, update } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    expect(button('Single match')?.getAttribute('aria-pressed')).toBe('true');
    expect(button('Best of 3')?.getAttribute('aria-pressed')).toBe('false');
    button('Best of 3')?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.mode.set', { mode: 'bestOf3' });
    update({ publicState: lobby({ mode: 'bestOf3' }) });
    expect(button('Best of 3')?.getAttribute('aria-pressed')).toBe('true');

    document.body.replaceChildren();
    const other = harness(guest, lobby({ mode: 'bestOf3' }), guestPrivate);
    mountGameController(document.body, other.context);
    expect(button('Best of 3')).toBeUndefined();
    expect(text()).toContain('Best of 3');
  });

  it('shows the score during the series and not in a single match', () => {
    const series = { wins: { X: 1, O: 2 }, played: 3, champion: 'O' as const, over: true };
    const { context } = harness(
      player,
      playing({ mode: 'bestOf3', series: { ...series, champion: null, over: false } }),
      hostPrivate,
    );
    mountGameController(document.body, context);
    expect(document.querySelector('.vm-score')?.getAttribute('aria-label')).toBe('X 1 × 2 O');
    document.body.replaceChildren();
    const single = harness(player, playing(), hostPrivate);
    mountGameController(document.body, single.context);
    expect(document.querySelector('.vm-score')).toBeNull();
  });

  it('between matches announces the match, counts down calmly and gives the host Next match', () => {
    const { context, sendCommand } = harness(player, between(), hostPrivate);
    mountGameController(document.body, context);
    expect(text()).toContain('Team X wins the match!');
    const countdown = document.querySelector('[role="timer"]');
    expect(countdown?.textContent).toBe('Next match in 10 s');
    const calm = harness(player, between({ turnEndsInMs: 3_000 }), hostPrivate);
    document.body.replaceChildren();
    mountGameController(document.body, calm.context);
    expect(document.querySelector('[role="timer"]')?.classList.contains('vm-timer-urgent')).toBe(
      false,
    );
    button('Next match')?.click();
    expect(calm.sendCommand).toHaveBeenCalledWith('tictaccrazy.match.next', {});
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it('hides Next match from the other players', () => {
    const { context } = harness(guest, between(), guestPrivate);
    mountGameController(document.body, context);
    expect(button('Next match')).toBeUndefined();
    expect(text()).toContain('Next match in 10 s');
  });

  it('announces the champion and offers no next match when the series is over', () => {
    const over = between({
      series: { wins: { X: 2, O: 0 }, played: 2, champion: 'X', over: true },
      turnEndsInMs: null,
    });
    const { context } = harness(player, over, hostPrivate);
    mountGameController(document.body, context);
    expect(text()).toContain('Team X wins the series!');
    expect(button('Next match')).toBeUndefined();
    expect(document.querySelector('[role="timer"]')).toBeNull();
  });
});

describe('board size', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const guestPrivate: GamePrivateState = { index: 1, side: 'O', host: false, hint: null };
  const guest = { participantId: 'p-bia', isHost: false };

  it('lets the game host pick the size and tells how many in a row win', () => {
    const { context, sendCommand, update } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    expect(button('4 × 4')?.getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('4 in a row wins');
    button('3 × 3')?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.size.set', { size: 3 });
    update({ publicState: lobby({ size: 3 }) });
    expect(button('3 × 3')?.getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('3 in a row wins');
  });

  it('shows the pick to the others without buttons', () => {
    const { context } = harness(guest, lobby({ size: 5 }), guestPrivate);
    mountGameController(document.body, context);
    expect(button('5 × 5')).toBeUndefined();
    expect(document.body.textContent).toContain('5 × 5');
  });

  it.each([3, 5] as const)('draws and navigates a %i x %i board', (size) => {
    const { context, sendCommand } = harness(
      player,
      playing({ size, board: Array.from({ length: size * size }, () => null) }),
      hostPrivate,
    );
    mountGameController(document.body, context);
    expect(document.querySelectorAll('[data-cell]')).toHaveLength(size * size);
    expect(edgeButtons()).toHaveLength(size * 4);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.move.push', {
      edge: 'top',
      index: 0,
    });
  });
});

describe('how many in a row win', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  it.each([
    [3, 3],
    [4, 4],
    [5, 5],
  ] as const)('tells on the match screen that %i x %i boards need %i in a row', (size, length) => {
    const { context } = harness(
      player,
      playing({ size, board: Array.from({ length: size * size }, () => null) }),
      hostPrivate,
    );
    mountGameController(document.body, context);
    expect(document.querySelector('.vm-win-length')?.textContent).toBe(
      `${String(length)} in a row wins`,
    );
  });

  it('keeps showing it on the result screen', () => {
    const finished = playing({
      phase: 'finished',
      turn: null,
      winner: { team: 'X', cells: [0, 1, 2, 3] },
    });
    const { context } = harness(player, finished, hostPrivate);
    mountGameController(document.body, context);
    expect(document.querySelector('.vm-win-length')?.textContent).toBe('4 in a row wins');
  });
});

describe('preview toggle', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const toggle = () => document.querySelector<HTMLElement>('[role="switch"]');
  const entry = (edge: string, index: number) =>
    edgeButtons().find(
      (node) => node.dataset['edge'] === edge && node.dataset['index'] === String(index),
    );
  const cell = (at: number) => document.querySelector<HTMLElement>(`[data-cell="${String(at)}"]`);
  const board = () => {
    const marks = [...EMPTY_BOARD] as GamePublicState['board'];
    marks[4] = 'O';
    return marks;
  };
  const select = () => entry('left', 1)?.dispatchEvent(new Event('pointerenter'));

  it('is on by default, under the board, for the players', () => {
    const { context } = harness(player, playing({ board: board() }), hostPrivate);
    mountGameController(document.body, context);
    expect(toggle()?.textContent).toBe('Move preview');
    expect(toggle()?.getAttribute('aria-checked')).toBe('true');
    select();
    expect(cell(4)?.textContent).toBe('X');
    expect(document.querySelectorAll('.vm-line')).toHaveLength(4);
  });

  it('off hides the faded marks and the line highlight but keeps the selected entry', () => {
    const { context } = harness(player, playing({ board: board() }), hostPrivate);
    mountGameController(document.body, context);
    select();
    toggle()?.click();
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    expect(document.querySelectorAll('[class*="vm-preview"]')).toHaveLength(0);
    expect(document.querySelectorAll('.vm-line')).toHaveLength(0);
    expect(cell(4)?.textContent).toBe('O');
    expect(entry('left', 1)?.classList.contains('vm-selected')).toBe(true);
    expect(entry('left', 1)?.querySelector('.vm-edge-mark')?.textContent).toBe('X');
    // Moving the selection with the preview off still changes only the entry.
    entry('left', 2)?.dispatchEvent(new Event('pointerenter'));
    expect(entry('left', 2)?.classList.contains('vm-selected')).toBe(true);
    expect(document.querySelectorAll('.vm-line')).toHaveLength(0);
  });

  it('on again brings the preview back for the selected entry', () => {
    const { context } = harness(player, playing({ board: board() }), hostPrivate);
    mountGameController(document.body, context);
    select();
    toggle()?.click();
    toggle()?.click();
    expect(cell(4)?.textContent).toBe('X');
    expect(cell(5)?.textContent).toBe('O');
  });

  it('is remembered in this browser, also on the next match screen', () => {
    const first = harness(player, playing({ board: board() }), hostPrivate);
    const unmount = mountGameController(document.body, first.context);
    toggle()?.click();
    expect(localStorage.getItem('tictaccrazy.preview')).toBe('false');
    unmount();
    const second = harness(player, playing({ board: board() }), hostPrivate);
    mountGameController(document.body, second.context);
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
    select();
    expect(document.querySelectorAll('[class*="vm-preview"]')).toHaveLength(0);
    second.update({ publicState: playing({ board: board(), turn: 1 }) });
    second.update({ publicState: playing({ board: board(), turn: 0 }) });
    expect(toggle()?.getAttribute('aria-checked')).toBe('false');
  });

  it('Space on the focused switch flips it and does not push a mark', () => {
    const { context, sendCommand } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    select();
    toggle()?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it('is not sent to the server', () => {
    const { context, sendCommand } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    toggle()?.click();
    expect(sendCommand).not.toHaveBeenCalled();
  });

  it('is not offered to the room host who is not playing', () => {
    const { context } = harness({ participantId: null, isHost: true }, playing(), null);
    mountGameController(document.body, context);
    expect(toggle()).toBeNull();
  });
});

describe('lobby layout', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const guestPrivate: GamePrivateState = { index: 1, side: 'O', host: false, hint: null };
  const guest = { participantId: 'p-bia', isHost: false };
  const panel = (name: string) => document.querySelector(`section[aria-label="${name}"]`);

  it('groups the teams and the settings in two panels', () => {
    const { context } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    expect(panel('Teams')?.querySelectorAll('.vm-side')).toHaveLength(2);
    expect(panel('Match settings')?.textContent).toContain('Game type');
    expect(panel('Match settings')?.textContent).toContain('Board size');
    expect(panel('Match settings')?.querySelector('.vm-side')).toBeNull();
  });

  it('explains the picked option of each setting and follows the pick', () => {
    const { context, update } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain('One match decides it.');
    expect(document.body.textContent).not.toContain('takes the series');
    update({ publicState: lobby({ mode: 'bestOf3', size: 5 }) });
    expect(document.body.textContent).toContain(
      'The first team to win two matches takes the series',
    );
    expect(document.body.textContent).not.toContain('One match decides it.');
    expect(document.body.textContent).toContain('5 in a row wins');
  });

  it('summarises the picks in one line, for everyone', () => {
    const state = lobby({ mode: 'bestOf3', size: 3 });
    for (const [viewer, priv] of [
      [player, hostPrivate],
      [guest, guestPrivate],
    ] as const) {
      document.body.replaceChildren();
      const { context } = harness(viewer, state, priv);
      mountGameController(document.body, context);
      expect(document.querySelector('.vm-summary')?.textContent).toBe(
        'Push-Push · Best of 3 · 3 × 3 · Classic',
      );
    }
  });

  it('gives the host a filled start button and tells the others to wait for the host', () => {
    const host = harness(player, lobby({ startRefusal: null }), hostPrivate);
    mountGameController(document.body, host.context);
    expect(button('Start match')?.classList.contains('vm-btn-go')).toBe(true);
    expect(document.body.textContent).not.toContain('Waiting for the host to start');

    document.body.replaceChildren();
    const other = harness(guest, lobby({ startRefusal: null }), guestPrivate);
    mountGameController(document.body, other.context);
    expect(document.body.textContent).toContain('Waiting for the host to start');
    expect(button('Start match')).toBeUndefined();
  });

  it('with the room admin in control, tells everyone to wait for the admin and offers no controls', () => {
    const first = harness(player, lobby({ startRefusal: null, control: 'admin' }), {
      ...guestPrivate,
      index: 0,
    });
    mountGameController(document.body, first.context);
    expect(document.body.textContent).toContain('Waiting for the room admin to start');
    expect(document.body.textContent).not.toContain('Waiting for the host to start');
    expect(button('Start match')).toBeUndefined();
  });

  it('with the room admin in control, says the admin can start and gives no seat the host tag', () => {
    const state = lobby({
      startRefusal: null,
      control: 'admin',
      players: [
        { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
        { nickname: 'Bia', side: 'O', online: true, bot: false, level: null },
      ],
    });
    const room = harness(player, state, { ...guestPrivate, index: 0 });
    mountGameController(document.body, room.context);
    expect(document.body.textContent).toContain('Ready. The room admin can start.');
    expect(document.body.textContent).not.toContain('The host can start');
    expect(document.body.textContent).toContain('Ana (you)');
    expect(document.body.textContent).not.toContain('(host)');
  });
});

describe('sliding push', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const guestPrivate: GamePrivateState = { index: 1, side: 'O', host: false, hint: null };
  const guest = { participantId: 'p-bia', isHost: false };
  const cell = (at: number) => document.querySelector<HTMLElement>(`[data-cell="${String(at)}"]`);
  const entry = (edge: string, index: number) =>
    edgeButtons().find(
      (node) => node.dataset['edge'] === edge && node.dataset['index'] === String(index),
    );

  it('lets the game host pick how marks enter and shows the pick, explained, to the others', () => {
    const { context, sendCommand, update } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    expect(button('Classic')?.getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('the first empty cell absorbs the push');
    button('Sliding')?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.push.set', { style: 'sliding' });
    update({ publicState: lobby({ pushStyle: 'sliding' }) });
    expect(button('Sliding')?.getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('slides to the last free cell');
    expect(document.querySelector('.vm-summary')?.textContent).toContain('Sliding');

    document.body.replaceChildren();
    const other = harness(guest, lobby({ pushStyle: 'sliding' }), guestPrivate);
    mountGameController(document.body, other.context);
    expect(button('Sliding')).toBeUndefined();
    expect(document.body.textContent).toContain('Sliding');
  });

  it('previews the mark at the last free cell instead of the entry cell', () => {
    const { context } = harness(player, playing({ pushStyle: 'sliding' }), hostPrivate);
    mountGameController(document.body, context);
    entry('left', 1)?.dispatchEvent(new Event('pointerenter'));
    expect(cell(7)?.textContent).toBe('X');
    expect(cell(7)?.classList.contains('vm-preview-X')).toBe(true);
    expect(cell(4)?.textContent).toBe('');
    expect(document.querySelectorAll('[class*="vm-preview"]')).toHaveLength(1);
  });

  it('previews the classic push when the entry cell is taken', () => {
    const board = [...EMPTY_BOARD] as GamePublicState['board'];
    board[4] = 'O';
    const { context } = harness(player, playing({ pushStyle: 'sliding', board }), hostPrivate);
    mountGameController(document.body, context);
    entry('left', 1)?.dispatchEvent(new Event('pointerenter'));
    expect(cell(4)?.textContent).toBe('X');
    expect(cell(5)?.textContent).toBe('O');
  });

  it('animates only the mark that slid, from the edge, for as many cells as it travelled', () => {
    const { context, update } = harness(player, playing({ pushStyle: 'sliding' }), hostPrivate);
    mountGameController(document.body, context);
    update({
      publicState: playing({
        pushStyle: 'sliding',
        turn: 1,
        lastMove: {
          team: 'X',
          edge: 'left',
          index: 1,
          fallen: null,
          shifted: false,
          landedAt: 7,
          power: null,
          vanished: null,
        },
      }),
    });
    const slid = [...document.querySelectorAll('[class*="vm-slide-"]')].map(
      (node) => (node as HTMLElement).dataset['cell'],
    );
    expect(slid).toEqual(['7']);
    expect(cell(7)?.classList.contains('vm-new')).toBe(true);
    expect(cell(7)?.style.getPropertyValue('--vm-travel')).toBe('3');
  });

  it('animates the whole line when marks were shifted', () => {
    const { context, update } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    update({
      publicState: playing({
        turn: 1,
        lastMove: {
          team: 'X',
          edge: 'left',
          index: 1,
          fallen: null,
          shifted: true,
          landedAt: 4,
          power: null,
          vanished: null,
        },
      }),
    });
    const slid = [...document.querySelectorAll('[class*="vm-slide-"]')].map(
      (node) => (node as HTMLElement).dataset['cell'],
    );
    expect(slid).toEqual(['4', '5', '6', '7']);
  });
});

describe('move limit', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const guestPrivate: GamePrivateState = { index: 1, side: 'O', host: false, hint: null };
  const guest = { participantId: 'p-bia', isHost: false };
  const text = () => document.body.textContent;
  const labelled = (label: string) =>
    [...document.querySelectorAll('button')].find(
      (node) => node.getAttribute('aria-label') === label,
    );

  it('lets the game host turn the limit on with 10 moves and off again', () => {
    const { context, sendCommand, update } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    expect(button('No limit')?.getAttribute('aria-pressed')).toBe('true');
    expect(labelled('More moves')).toBeUndefined();
    button('Limit')?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.limit.set', { limit: 10 });
    update({ publicState: lobby({ moveLimit: 10 }) });
    expect(button('Limit')?.getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('Each team has 10 moves');
    expect(document.querySelector('.vm-summary')?.textContent).toContain('10 moves');
    button('No limit')?.click();
    expect(sendCommand).toHaveBeenLastCalledWith('tictaccrazy.limit.set', { limit: null });
  });

  it('steps the limit by two and stops at 6 and 30', () => {
    const { context, sendCommand, update } = harness(player, lobby({ moveLimit: 10 }), hostPrivate);
    mountGameController(document.body, context);
    labelled('More moves')?.click();
    expect(sendCommand).toHaveBeenLastCalledWith('tictaccrazy.limit.set', { limit: 12 });
    labelled('Fewer moves')?.click();
    expect(sendCommand).toHaveBeenLastCalledWith('tictaccrazy.limit.set', { limit: 8 });
    update({ publicState: lobby({ moveLimit: 6 }) });
    expect(labelled('Fewer moves')?.disabled).toBe(true);
    update({ publicState: lobby({ moveLimit: 30 }) });
    expect(labelled('More moves')?.disabled).toBe(true);
  });

  it('shows the pick to the others without controls', () => {
    const { context } = harness(guest, lobby({ moveLimit: 12 }), guestPrivate);
    mountGameController(document.body, context);
    expect(text()).toContain('12 moves each');
    expect(button('Limit')).toBeUndefined();
    expect(labelled('More moves')).toBeUndefined();
  });

  it('shows the moves each team has left during the match', () => {
    const { context } = harness(
      player,
      playing({ moveLimit: 6, movesLeft: { X: 4, O: 5 } }),
      hostPrivate,
    );
    mountGameController(document.body, context);
    expect(document.querySelector('.vm-moves')?.textContent).toBe('Moves leftX 4O 5');
    expect(document.querySelector('.vm-moves-X')?.textContent).toBe('X 4');
  });

  it('announces a win on marks, a draw and a drawn series', () => {
    const finished = (overrides: Partial<GamePublicState>) =>
      playing({ phase: 'finished', turn: null, turnEndsInMs: 30_000, moveLimit: 6, ...overrides });
    const mount = (state: GamePublicState) => {
      document.body.replaceChildren();
      mountGameController(document.body, harness(player, state, hostPrivate).context);
    };
    mount(finished({ winner: { team: 'O', cells: [] }, endedBy: 'limit' }));
    expect(text()).toContain('Team O wins on marks!');
    mount(finished({ draw: true, endedBy: 'limit' }));
    expect(text()).toContain('It is a draw!');
    const open = { wins: { X: 1, O: 0 }, played: 2, champion: null, over: false };
    mount(finished({ draw: true, endedBy: 'limit', mode: 'bestOf3', series: open }));
    expect(text()).toContain('This match is played again');
    expect(button('Next match')).toBeDefined();
    mount(
      finished({
        draw: true,
        endedBy: 'limit',
        mode: 'bestOf3',
        series: { ...open, wins: { X: 1, O: 1 }, played: 5, over: true },
      }),
    );
    expect(text()).toContain('The series ends in a draw!');
    expect(button('Next match')).toBeUndefined();
    // A repeated position says why it is a draw.
    mount(finished({ draw: true, endedBy: 'repetition' }));
    expect(text()).toContain('Same position three times: it is a draw!');
    mount(finished({ draw: true, endedBy: 'repetition', mode: 'bestOf3', series: open }));
    expect(text()).toContain('Same position three times: draw! This match is played again.');
  });
});

describe('fast turns', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const guestPrivate: GamePrivateState = { index: 1, side: 'O', host: false, hint: null };
  const guest = { participantId: 'p-bia', isHost: false };
  const text = () => document.body.textContent;
  const timerNode = () => document.querySelector('[role="timer"]');

  it('lets the game host pick normal or fast turns, then 3, 5 or 8 seconds', () => {
    const { context, sendCommand, update } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    expect(button('Normal')?.getAttribute('aria-pressed')).toBe('true');
    expect(button('5 s')).toBeUndefined();
    button('Fast')?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.time.set', { seconds: 8 });
    update({ publicState: lobby({ turnSeconds: 8 }) });
    expect(button('Fast')?.getAttribute('aria-pressed')).toBe('true');
    expect(button('8 s')?.getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('Each move has 8 seconds');
    expect(document.querySelector('.vm-summary')?.textContent).toContain('8 s per move');
    button('3 s')?.click();
    expect(sendCommand).toHaveBeenLastCalledWith('tictaccrazy.time.set', { seconds: 3 });
    button('Normal')?.click();
    expect(sendCommand).toHaveBeenLastCalledWith('tictaccrazy.time.set', { seconds: null });
  });

  it('shows the pick to the others without controls', () => {
    const { context } = harness(guest, lobby({ turnSeconds: 5 }), guestPrivate);
    mountGameController(document.body, context);
    expect(text()).toContain('5 s per move');
    expect(button('8 s')).toBeUndefined();
    expect(button('3 s')).toBeUndefined();
  });

  it('turns red in the last 3 seconds of a fast move', () => {
    const at = (turnSeconds: number | null, turnEndsInMs: number) => {
      document.body.replaceChildren();
      const { context } = harness(player, playing({ turnSeconds, turnEndsInMs }), hostPrivate);
      mountGameController(document.body, context);
      return timerNode()?.classList.contains('vm-timer-urgent');
    };
    expect(at(8, 6_000)).toBe(false);
    expect(at(8, 3_000)).toBe(true);
    expect(at(8, 2_100)).toBe(true);
    expect(at(5, 4_000)).toBe(false);
    expect(at(5, 3_000)).toBe(true);
  });

  it('never turns red when the whole move lasts 3 seconds', () => {
    const { context } = harness(
      player,
      playing({ turnSeconds: 3, turnEndsInMs: 1_000 }),
      hostPrivate,
    );
    mountGameController(document.body, context);
    expect(timerNode()?.classList.contains('vm-timer-urgent')).toBe(false);
  });

  it('keeps the red at 6 seconds for normal turns', () => {
    const { context } = harness(player, playing({ turnEndsInMs: 6_000 }), hostPrivate);
    mountGameController(document.body, context);
    expect(timerNode()?.classList.contains('vm-timer-urgent')).toBe(true);
  });
});

describe('bots', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const guestPrivate: GamePrivateState = { index: 1, side: 'O', host: false, hint: null };
  const guest = { participantId: 'p-bia', isHost: false };
  const withBot = (overrides: Partial<GamePublicState> = {}) =>
    lobby({
      players: [
        { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
        { nickname: 'Mario', side: 'O', online: true, bot: true, level: 'normal' },
      ],
      startRefusal: null,
      ...overrides,
    });
  const buttons = (text: string) =>
    [...document.querySelectorAll('button')].filter((node) => node.textContent === text);

  it('lets the game host add and remove a bot on each side', () => {
    const { context, sendCommand } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    const add = buttons('Add bot');
    expect(add).toHaveLength(2);
    add[1]?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.bot.add', { side: 'O' });
    expect(buttons('Remove bot').every((node) => node.disabled)).toBe(true);

    document.body.replaceChildren();
    const other = harness(player, withBot(), hostPrivate);
    mountGameController(document.body, other.context);
    const remove = buttons('Remove bot');
    expect(remove[0]?.disabled).toBe(true);
    remove[1]?.click();
    expect(other.sendCommand).toHaveBeenCalledWith('tictaccrazy.bot.remove', { side: 'O' });
  });

  it('lets the game host pick the level of each bot, normal by default', () => {
    const { context, sendCommand } = harness(player, withBot(), hostPrivate);
    mountGameController(document.body, context);
    const pressed = (text: string) => buttons(text)[0]?.getAttribute('aria-pressed');
    expect(pressed('Normal')).toBe('true');
    expect(pressed('Easy')).toBe('false');
    buttons('Hard')[0]?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.bot.level', { seat: 1, level: 'hard' });
  });

  it('shows the bot level to a guest without letting them change it', () => {
    const { context } = harness(
      guest,
      withBot({
        players: [
          { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
          { nickname: 'Bia', side: 'O', online: true, bot: false, level: null },
          { nickname: 'Mario', side: 'O', online: true, bot: true, level: 'hard' },
        ],
      }),
      guestPrivate,
    );
    mountGameController(document.body, context);
    expect(document.querySelector('.vm-bot-level')?.textContent).toContain('Hard');
    expect(buttons('Hard')).toHaveLength(0);
  });

  it('stops offering a bot on a full side', () => {
    const full = withBot({
      players: [
        { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
        { nickname: 'Bia', side: 'X', online: true, bot: false, level: null },
        { nickname: 'Mario', side: 'O', online: true, bot: true, level: 'normal' },
        { nickname: 'Luigi', side: 'O', online: true, bot: true, level: 'normal' },
      ],
    });
    const { context } = harness(player, full, hostPrivate);
    mountGameController(document.body, context);
    expect(buttons('Add bot').every((node) => node.disabled)).toBe(true);
  });

  it('labels a bot in the teams and gives no controls to the others', () => {
    const { context } = harness(guest, withBot(), guestPrivate);
    mountGameController(document.body, context);
    expect(document.body.textContent).toMatch(/Mario.*\(bot\)/);
    expect(buttons('Add bot')).toHaveLength(0);
    expect(document.body.textContent).not.toContain('Ana (bot)');
  });

  it('marks the game host as the first person, not a bot', () => {
    const first = withBot({
      players: [
        { nickname: 'Mario', side: 'X', online: true, bot: true, level: 'normal' },
        { nickname: 'Ana', side: 'O', online: true, bot: false, level: null },
      ],
    });
    const { context } = harness(guest, first, guestPrivate);
    mountGameController(document.body, context);
    const items = [...document.querySelectorAll('.vm-players li')].map((node) => node.textContent);
    expect(items.find((text) => text.startsWith('Ana'))).toContain('host');
    expect(items.find((text) => text.startsWith('Mario'))).not.toContain('host');
  });

  it('says whose turn it is when a bot plays, with the label', () => {
    const state = playing({
      players: [
        { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
        { nickname: 'Mario', side: 'O', online: true, bot: true, level: 'normal' },
      ],
      turn: 1,
    });
    const { context } = harness(player, state, hostPrivate);
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain('Mario (bot)');
  });

  it('explains why a lobby of only bots cannot start', () => {
    const { context } = harness(player, withBot({ startRefusal: 'NO_HUMAN_PLAYER' }), hostPrivate);
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain('At least one person has to play.');
  });
});

describe('sound effects', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const switches = () => [...document.querySelectorAll<HTMLElement>('[role="switch"]')];
  const soundSwitch = () => switches().find((node) => node.textContent === 'Sound effects');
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
      let wave = 'sine';
      return {
        set type(value: string) {
          wave = value;
        },
        frequency: {
          setValueAtTime: () => undefined,
          exponentialRampToValueAtTime: () => undefined,
        },
        connect: () => undefined,
        start: () => started.push(wave),
        stop: () => undefined,
      };
    }
  }

  beforeEach(() => {
    started.length = 0;
    localStorage.clear();
    Object.defineProperty(window, 'AudioContext', { value: FakeContext, configurable: true });
  });
  afterEach(() => {
    Reflect.deleteProperty(window, 'AudioContext');
    localStorage.clear();
  });

  const move = (overrides: Partial<NonNullable<GamePublicState['lastMove']>> = {}) => ({
    team: 'X' as const,
    edge: 'left' as const,
    index: 0,
    fallen: null,
    shifted: false,
    landedAt: 0,
    power: null,
    vanished: null,
    ...overrides,
  });

  it('is on by default, next to the preview switch, for the players', () => {
    const { context } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    expect(soundSwitch()?.getAttribute('aria-checked')).toBe('true');
    expect(switches()[0]?.textContent).toBe('Move preview');
  });

  it('stays silent on the first render and on a state without a new move', () => {
    const state = playing({ lastMove: move() });
    const { context, update } = harness(player, state, hostPrivate);
    mountGameController(document.body, context);
    expect(started).toEqual([]);
    update({ publicState: { ...state, turnEndsInMs: 15_000 } });
    expect(started).toEqual([]);
  });

  it('plays a note for a new move, once', () => {
    const { context, update } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    update({ publicState: playing({ lastMove: move() }) });
    expect(started).toEqual(['sine']);
    update({ publicState: playing({ lastMove: move(), turnEndsInMs: 10_000 }) });
    expect(started).toEqual(['sine']);
  });

  it('plays the push and the fall of a pushed line, and the win of the last move', () => {
    const { context, update } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    update({ publicState: playing({ lastMove: move({ shifted: true, fallen: 'O' }) }) });
    expect(started).toEqual(['triangle', 'square']);
    started.length = 0;
    update({
      publicState: playing({
        phase: 'finished',
        turn: null,
        winner: { team: 'X', cells: [0, 1, 2, 3] },
        lastMove: move({ edge: 'top' }),
      }),
    });
    expect(started).toEqual(['sine', 'sine', 'sine', 'sine', 'sine']);
  });

  describe('countdown', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('ticks once for each of the last seconds of the move of the player of the turn', () => {
      const { context } = harness(player, playing({ turnEndsInMs: 4_000 }), hostPrivate);
      mountGameController(document.body, context);
      // 4, 3, 2 and 1 seconds left: a tick each (four notes), then the two falling notes of the time up, once.
      expect(started).toHaveLength(1);
      vi.advanceTimersByTime(1_000);
      expect(started).toHaveLength(2);
      vi.advanceTimersByTime(3_000);
      expect(started).toHaveLength(6);
      vi.advanceTimersByTime(2_000);
      expect(started).toHaveLength(6);
    });

    it('stays silent while there is time, for the others, and when muted', () => {
      const long = harness(player, playing({ turnEndsInMs: 20_000 }), hostPrivate);
      const stopLong = mountGameController(document.body, long.context);
      vi.advanceTimersByTime(10_000);
      expect(started).toEqual([]);
      stopLong();

      const other = harness(
        { participantId: 'p-bia', isHost: false },
        playing({ turnEndsInMs: 3_000 }),
        { index: 1, side: 'O', host: false, hint: null },
      );
      const stopOther = mountGameController(document.body, other.context);
      vi.advanceTimersByTime(3_000);
      expect(started).toEqual([]);
      stopOther();

      localStorage.setItem('tictaccrazy.sound', 'false');
      const muted = harness(player, playing({ turnEndsInMs: 3_000 }), hostPrivate);
      mountGameController(document.body, muted.context);
      vi.advanceTimersByTime(3_000);
      expect(started).toEqual([]);
    });

    it('does not tick twice for a second when a state is published again in the same move', () => {
      const { context, update } = harness(player, playing({ turnEndsInMs: 3_000 }), hostPrivate);
      mountGameController(document.body, context);
      expect(started).toHaveLength(1);
      update({ publicState: playing({ turnEndsInMs: 3_000 }) });
      expect(started).toHaveLength(1);
    });

    it('turns on from a higher number again for the next move', () => {
      const { context, update } = harness(player, playing({ turnEndsInMs: 2_000 }), hostPrivate);
      mountGameController(document.body, context);
      vi.advanceTimersByTime(2_000);
      const before = started.length;
      update({ publicState: playing({ turnEndsInMs: 20_000 }) });
      vi.advanceTimersByTime(19_000);
      update({ publicState: playing({ turnEndsInMs: 2_000 }) });
      expect(started.length).toBeGreaterThan(before);
    });
  });

  it('muting stops the sounds and is remembered in this browser', () => {
    const first = harness(player, playing(), hostPrivate);
    const unmount = mountGameController(document.body, first.context);
    soundSwitch()?.click();
    expect(soundSwitch()?.getAttribute('aria-checked')).toBe('false');
    expect(localStorage.getItem('tictaccrazy.sound')).toBe('false');
    first.update({ publicState: playing({ lastMove: move() }) });
    expect(started).toEqual([]);
    unmount();
    const second = harness(player, playing(), hostPrivate);
    mountGameController(document.body, second.context);
    expect(soundSwitch()?.getAttribute('aria-checked')).toBe('false');
  });
});

describe('ghost game', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const guestPrivate: GamePrivateState = { index: 1, side: 'O', host: false, hint: null };
  const guest = { participantId: 'p-bia', isHost: false };
  const text = () => document.body.textContent;
  const blank = () => Array.from({ length: 9 }, () => null) as GamePublicState['board'];
  const marks = (...cells: [number, 'X' | 'O'][]) => {
    const board = blank();
    for (const [at, mark] of cells) board[at] = mark;
    return board;
  };
  const ghostLobby = (overrides: Partial<GamePublicState> = {}) =>
    lobby({ game: 'ghost', size: 3, board: blank(), ...overrides });
  const ghostPlaying = (overrides: Partial<GamePublicState> = {}) =>
    playing({ game: 'ghost', size: 3, board: blank(), ...overrides });
  const cell = (at: number) =>
    document.querySelector<HTMLButtonElement>(`[data-cell="${String(at)}"]`);
  const labelled = (label: string) =>
    [...document.querySelectorAll('button')].find(
      (node) => node.getAttribute('aria-label') === label,
    );

  it('lets the game host pick the game, and the others see the pick explained', () => {
    const { context, sendCommand, update } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    expect(button('Push-Push')?.getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('pushes the line along');
    button('Ghost')?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.game.set', { game: 'ghost' });
    update({ publicState: ghostLobby() });
    expect(button('Ghost')?.getAttribute('aria-pressed')).toBe('true');
    expect(text()).toContain('its oldest mark vanish');
    expect(document.querySelector('.vm-summary')?.textContent).toMatch(/^Ghost · /);

    document.body.replaceChildren();
    const other = harness(guest, ghostLobby(), guestPrivate);
    mountGameController(document.body, other.context);
    expect(button('Ghost')).toBeUndefined();
    expect(text()).toContain('Ghost');
  });

  it('only offers the push style when pushing', () => {
    const { context, update } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    expect(button('Sliding')).toBeDefined();
    update({ publicState: ghostLobby() });
    expect(button('Sliding')).toBeUndefined();
    expect(text()).not.toContain('Classic');
    expect(document.querySelector('.vm-summary')?.textContent).not.toContain('Classic');
  });

  it('lets the move limit go from 2 to 100 in the Ghost game and 6 to 30 when pushing', () => {
    const { context, update } = harness(player, ghostLobby({ moveLimit: 2 }), hostPrivate);
    mountGameController(document.body, context);
    expect(labelled('Fewer moves')?.disabled).toBe(true);
    expect(labelled('More moves')?.disabled).toBe(false);
    update({ publicState: ghostLobby({ moveLimit: 100 }) });
    expect(labelled('More moves')?.disabled).toBe(true);
    expect(labelled('Fewer moves')?.disabled).toBe(false);
    update({ publicState: lobby({ moveLimit: 6 }) });
    expect(labelled('Fewer moves')?.disabled).toBe(true);
    update({ publicState: lobby({ moveLimit: 30 }) });
    expect(labelled('More moves')?.disabled).toBe(true);
  });

  it('draws a board of cells to click, with no edge arrows, and says how many marks are kept', () => {
    const { context } = harness(player, ghostPlaying(), hostPrivate);
    mountGameController(document.body, context);
    expect(document.querySelectorAll('[data-cell]')).toHaveLength(9);
    expect(edgeButtons()).toHaveLength(0);
    expect(text()).toContain('Each team keeps 4 marks; the oldest vanishes.');
  });

  it('places the mark in the clicked empty cell, on my turn only', () => {
    const { context, sendCommand } = harness(
      player,
      ghostPlaying({ board: marks([0, 'O']) }),
      hostPrivate,
    );
    mountGameController(document.body, context);
    expect(cell(0)?.disabled).toBe(true);
    cell(4)?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.mark.place', { cell: 4 });

    document.body.replaceChildren();
    const waiting = harness(player, ghostPlaying({ turn: 1 }), hostPrivate);
    mountGameController(document.body, waiting.context);
    expect(cell(4)?.disabled).toBe(true);
  });

  it('moves the selection with the arrow keys and places with Enter or Space', () => {
    const { context, sendCommand } = harness(
      player,
      ghostPlaying({ board: marks([0, 'O']) }),
      hostPrivate,
    );
    mountGameController(document.body, context);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(cell(1)?.classList.contains('vm-selected')).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(cell(4)?.classList.contains('vm-selected')).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(sendCommand).toHaveBeenLastCalledWith('tictaccrazy.mark.place', { cell: 4 });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(sendCommand).toHaveBeenCalledTimes(2);
  });

  it('shows the faded mark on the selected cell, and the preview switch turns it off', () => {
    const { context } = harness(player, ghostPlaying(), hostPrivate);
    mountGameController(document.body, context);
    cell(4)?.dispatchEvent(new Event('pointerenter'));
    expect(cell(4)?.classList.contains('vm-preview-X')).toBe(true);
    expect(cell(4)?.textContent).toBe('X');
    cell(4)?.dispatchEvent(new Event('pointerleave'));
    expect(cell(4)?.textContent).toBe('');
    cell(4)?.dispatchEvent(new Event('pointerenter'));
    document.querySelector<HTMLElement>('[role="switch"]')?.click();
    expect(cell(4)?.classList.contains('vm-preview-X')).toBe(false);
    expect(cell(4)?.textContent).toBe('');
    expect(cell(4)?.classList.contains('vm-selected')).toBe(true);
  });

  it('draws the mark that will vanish translucent and named for everyone', () => {
    const state = ghostPlaying({
      board: marks([0, 'X'], [2, 'X'], [7, 'X'], [4, 'O']),
      vanishing: 0,
    });
    for (const viewer of [player, guest]) {
      document.body.replaceChildren();
      const { context } = harness(viewer, state, viewer === player ? hostPrivate : guestPrivate);
      mountGameController(document.body, context);
      expect(cell(0)?.classList.contains('vm-vanishing')).toBe(true);
      expect(cell(0)?.getAttribute('aria-label')).toContain('vanishes with the next mark');
      expect(document.querySelectorAll('.vm-vanishing')).toHaveLength(1);
    }
    document.body.replaceChildren();
    const { context } = harness(player, ghostPlaying({ board: state.board }), hostPrivate);
    mountGameController(document.body, context);
    expect(document.querySelectorAll('.vm-vanishing')).toHaveLength(0);
  });

  it('fades out the mark that just vanished and pops the new one, once', () => {
    const before = ghostPlaying({
      board: marks([0, 'X'], [2, 'X'], [7, 'X'], [4, 'O']),
      vanishing: 0,
    });
    const { context, update } = harness(player, before, hostPrivate);
    mountGameController(document.body, context);
    const move = {
      team: 'X' as const,
      edge: null,
      index: null,
      fallen: null,
      shifted: false,
      landedAt: 8,
      power: null,
      vanished: 0,
    };
    update({
      publicState: ghostPlaying({
        board: marks([2, 'X'], [7, 'X'], [8, 'X'], [4, 'O']),
        turn: 1,
        lastMove: move,
      }),
    });
    expect(cell(0)?.classList.contains('vm-vanished')).toBe(true);
    expect(cell(0)?.textContent).toBe('X');
    expect(cell(8)?.classList.contains('vm-new')).toBe(true);
    update({
      publicState: ghostPlaying({
        board: marks([2, 'X'], [7, 'X'], [8, 'X'], [4, 'O']),
        turn: 1,
        lastMove: move,
        turnEndsInMs: 12_000,
      }),
    });
    expect(cell(0)?.classList.contains('vm-vanished')).toBe(false);
    expect(cell(0)?.textContent).toBe('');
  });

  it('highlights the winning line', () => {
    const { context } = harness(
      player,
      ghostPlaying({
        phase: 'finished',
        turn: null,
        board: marks([0, 'X'], [1, 'X'], [2, 'X'], [3, 'O'], [4, 'O']),
        winner: { team: 'X', cells: [0, 1, 2] },
      }),
      hostPrivate,
    );
    mountGameController(document.body, context);
    expect(document.querySelectorAll('.vm-win')).toHaveLength(3);
  });
});

describe('an entry used twice in a row', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const blocked = { edge: 'left' as const, index: 0 };
  const entry = () =>
    document.querySelector<HTMLButtonElement>('[data-edge="left"][data-index="0"]');

  it('is disabled with an explanation for the team of the turn, and the others stay usable', () => {
    const { context, sendCommand } = harness(
      player,
      playing({ blockedEntries: [blocked] }),
      hostPrivate,
    );
    mountGameController(document.body, context);
    expect(entry()?.disabled).toBe(true);
    expect(entry()?.getAttribute('aria-label')).toContain('already used twice in a row');
    entry()?.click();
    expect(sendCommand).not.toHaveBeenCalled();
    const other = document.querySelector<HTMLButtonElement>('[data-edge="left"][data-index="1"]');
    expect(other?.disabled).toBe(false);
    other?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.move.push', { edge: 'left', index: 1 });
  });

  it('stays enabled when nothing is blocked', () => {
    const { context } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    expect(entry()?.disabled).toBe(false);
  });
});

describe('quick reactions', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const feed = () => [...document.querySelectorAll('.vm-reaction-chip')].map((n) => n.textContent);

  it('offers the six reactions to a player in a match and sends the one tapped, but not in the lobby', () => {
    const lobbyScreen = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, lobbyScreen.context);
    expect(document.querySelector('[data-reaction]')).toBeNull();

    document.body.replaceChildren();
    const { context, sendCommand } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    expect(document.querySelectorAll<HTMLButtonElement>('[data-reaction]')).toHaveLength(6);
    document.querySelector<HTMLButtonElement>('[data-reaction="fire"]')?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.reaction.send', { reaction: 'fire' });
  });

  it('shows no reaction bar to the screen of someone without a seat', () => {
    const { context } = harness({ participantId: null, isHost: true }, lobby(), null);
    mountGameController(document.body, context);
    expect(document.querySelector('[data-reaction]')).toBeNull();
  });

  it('shows a reaction that arrives with the name of who sent it for 3 seconds, and not one already there', () => {
    vi.useFakeTimers();
    try {
      const { context, update } = harness(
        player,
        playing({ reactions: [{ seat: 1, reaction: 'laugh', n: 1 }] }),
        hostPrivate,
      );
      mountGameController(document.body, context);
      // The reaction that was already in the first state is not shown again.
      expect(feed()).toEqual([]);
      update({ publicState: playing({ reactions: [{ seat: 1, reaction: 'fire', n: 2 }] }) });
      expect(feed()).toEqual(['🔥 Bia']);
      // The same reaction in a later state does not repeat.
      update({ publicState: playing({ reactions: [{ seat: 1, reaction: 'fire', n: 2 }] }) });
      expect(feed()).toEqual(['🔥 Bia']);
      vi.advanceTimersByTime(3_000);
      expect(feed()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('hint for the partner', () => {
  const pair = (overrides: Partial<GamePublicState> = {}) =>
    playing({
      players: [
        { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
        { nickname: 'Bia', side: 'O', online: true, bot: false, level: null },
        { nickname: 'Caio', side: 'X', online: true, bot: false, level: null },
        { nickname: 'Duda', side: 'O', online: true, bot: false, level: null },
      ],
      turn: 0,
      ...overrides,
    });
  const partner: GamePrivateState = { index: 2, side: 'X', host: false, hint: null };
  const mover: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const rival: GamePrivateState = { index: 1, side: 'O', host: false, hint: null };
  const entry = (side: string, index: number) =>
    document.querySelector<HTMLButtonElement>(
      `[data-edge="${side}"][data-index="${String(index)}"]`,
    );

  it('lets the partner of the turn tap an entry to suggest it, without pushing', () => {
    const { context, sendCommand } = harness(
      { participantId: 'p-caio', isHost: false },
      pair(),
      partner,
    );
    mountGameController(document.body, context);
    expect(document.body.textContent).toContain('Tap an entry or cell to suggest');
    expect(entry('left', 1)?.disabled).toBe(false);
    entry('left', 1)?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.hint.set', { edge: 'left', index: 1 });
    expect(sendCommand).not.toHaveBeenCalledWith('tictaccrazy.move.push', expect.anything());
  });

  it('marks the hinted entry for the mover, who still pushes where they want', () => {
    const { context, sendCommand } = harness(player, pair(), {
      ...mover,
      hint: { edge: 'top', index: 2 },
    });
    mountGameController(document.body, context);
    expect(entry('top', 2)?.classList.contains('vm-hint')).toBe(true);
    expect(entry('top', 2)?.getAttribute('aria-label')).toContain('suggested by your team');
    expect(document.body.textContent).not.toContain('Tap an entry or cell to suggest');
    entry('left', 0)?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.move.push', { edge: 'left', index: 0 });
  });

  it('gives the rival team no hint and no way to send one', () => {
    const { context } = harness({ participantId: 'p-bia', isHost: false }, pair(), rival);
    mountGameController(document.body, context);
    expect(entry('left', 1)?.disabled).toBe(true);
    expect(document.querySelector('.vm-hint')).toBeNull();
    expect(document.body.textContent).not.toContain('Tap an entry or cell to suggest');
  });

  it('offers no hint when the player of the turn is a bot', () => {
    const state = pair({
      players: [
        { nickname: 'Mario', side: 'X', online: true, bot: true, level: 'normal' },
        { nickname: 'Bia', side: 'O', online: true, bot: false, level: null },
        { nickname: 'Caio', side: 'X', online: true, bot: false, level: null },
        { nickname: 'Duda', side: 'O', online: true, bot: false, level: null },
      ],
    });
    const { context } = harness({ participantId: 'p-caio', isHost: false }, state, partner);
    mountGameController(document.body, context);
    expect(entry('left', 1)?.disabled).toBe(true);
  });

  it('works on the cells of the Ghost game, for the partner and the mover', () => {
    const state = pair({ game: 'ghost' });
    const { context, sendCommand } = harness(
      { participantId: 'p-caio', isHost: false },
      state,
      partner,
    );
    mountGameController(document.body, context);
    document.querySelector<HTMLButtonElement>('[data-cell="5"]')?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.hint.set', { cell: 5 });

    document.body.replaceChildren();
    const other = harness(player, state, { ...mover, hint: { cell: 5 } });
    mountGameController(document.body, other.context);
    expect(document.querySelector('[data-cell="5"]')?.classList.contains('vm-hint')).toBe(true);
    document.querySelector<HTMLButtonElement>('[data-cell="6"]')?.click();
    expect(other.sendCommand).toHaveBeenCalledWith('tictaccrazy.mark.place', { cell: 6 });
  });
});

describe('powers game', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const rivalPrivate: GamePrivateState = { index: 1, side: 'O', host: false, hint: null };
  const board = (marks: Record<number, 'X' | 'O'>) =>
    Array.from({ length: 16 }, (_, at) => marks[at] ?? null);
  const powered = (
    power: 'remove' | 'swap' | 'double',
    overrides: Partial<GamePublicState> = {},
  ): GamePublicState =>
    playing({
      game: 'powers',
      board: board({ 0: 'X', 5: 'O', 10: 'X', 15: 'O' }),
      powers: {
        X: { power, used: false },
        O: { power: power === 'remove' ? 'swap' : 'remove', used: false },
      },
      ...overrides,
    });
  const useButton = () => document.querySelector<HTMLButtonElement>('[data-power]');
  const cell = (at: number) => document.querySelector<HTMLElement>(`[data-cell="${String(at)}"]`);
  const entry = (edge: string, index: number) =>
    document.querySelector<HTMLButtonElement>(
      `[data-edge="${edge}"][data-index="${String(index)}"]`,
    );

  it('offers Powers as the third game and lets the host pick it', () => {
    const { context, sendCommand } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    const powersButton = [...document.querySelectorAll('button')].find(
      (node) => node.textContent === 'Powers',
    );
    powersButton?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.game.set', { game: 'powers' });
  });

  it('shows the power of each team to everyone, and the use button only to the team of the turn', () => {
    const { context } = harness(player, powered('remove'), hostPrivate);
    mountGameController(document.body, context);
    const chips = [...document.querySelectorAll('.vm-power-chip')].map((node) => node.textContent);
    expect(chips).toEqual(['Team X: Remove (ready)', 'Team O: Swap (ready)']);
    expect(useButton()?.textContent).toBe('Use power: Remove');

    document.body.replaceChildren();
    const rival = harness(
      { participantId: 'p-bia', isHost: false },
      powered('remove'),
      rivalPrivate,
    );
    mountGameController(document.body, rival.context);
    expect(document.querySelectorAll('.vm-power-chip')).toHaveLength(2);
    expect(useButton()).toBeNull();
  });

  it('marks a used power and offers no button for it', () => {
    const state = powered('remove');
    const used = {
      ...state,
      powers: state.powers && { ...state.powers, X: { power: 'remove' as const, used: true } },
    };
    const { context } = harness(player, used, hostPrivate);
    mountGameController(document.body, context);
    expect(document.querySelector('.vm-power-chip[data-team="X"]')?.getAttribute('data-used')).toBe(
      'true',
    );
    expect(useButton()).toBeNull();
  });

  it('remove: aims, takes a rival mark only, and sends one command', () => {
    const { context, sendCommand } = harness(player, powered('remove'), hostPrivate);
    mountGameController(document.body, context);
    useButton()?.click();
    expect(document.body.textContent).toContain('Tap a rival mark to remove it.');
    // Pushing is off while aiming, and a mark of the own team is not a target.
    expect(entry('left', 0)?.disabled).toBe(true);
    cell(0)?.click();
    expect(sendCommand).not.toHaveBeenCalled();
    cell(5)?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.power.use', { power: 'remove', cell: 5 });
  });

  it('cancel goes back to pushing', () => {
    const { context, sendCommand } = harness(player, powered('remove'), hostPrivate);
    mountGameController(document.body, context);
    useButton()?.click();
    [...document.querySelectorAll('button')].find((node) => node.textContent === 'Cancel')?.click();
    expect(document.querySelector('.vm-power-prompt')).toBeNull();
    expect(entry('left', 0)?.disabled).toBe(false);
    entry('left', 0)?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.move.push', { edge: 'left', index: 0 });
  });

  it('swap: takes two marks of different teams, ignoring the same team and the same mark twice', () => {
    const { context, sendCommand } = harness(player, powered('swap'), hostPrivate);
    mountGameController(document.body, context);
    useButton()?.click();
    cell(0)?.click();
    expect(cell(0)?.classList.contains('vm-picked')).toBe(true);
    // Same team and the same mark again are ignored; the aim keeps waiting for the second target.
    cell(10)?.click();
    cell(0)?.click();
    expect(sendCommand).not.toHaveBeenCalled();
    cell(15)?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.power.use', {
      power: 'swap',
      cells: [0, 15],
    });
  });

  it('double: takes two different entries', () => {
    const { context, sendCommand } = harness(player, powered('double'), hostPrivate);
    mountGameController(document.body, context);
    useButton()?.click();
    expect(cell(5)?.classList.contains('vm-pickable')).toBe(false);
    entry('left', 1)?.click();
    entry('left', 1)?.click();
    expect(sendCommand).not.toHaveBeenCalled();
    entry('top', 2)?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.power.use', {
      power: 'double',
      entries: [
        { edge: 'left', index: 1 },
        { edge: 'top', index: 2 },
      ],
    });
  });

  it('drops the aim when the turn passes', () => {
    const { context, update } = harness(player, powered('remove'), hostPrivate);
    mountGameController(document.body, context);
    useButton()?.click();
    expect(document.querySelector('.vm-power-prompt')).not.toBeNull();
    update({ publicState: powered('remove', { turn: 1 }) });
    expect(document.querySelector('.vm-power-prompt')).toBeNull();
  });
});

describe('arena', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };
  const four = (extra: Partial<GamePublicState> = {}) =>
    playing({
      mode: 'arena',
      players: [
        { nickname: 'Ana', side: 'X', online: true, bot: false, level: null },
        { nickname: 'Bia', side: 'O', online: true, bot: false, level: null },
        { nickname: 'Caio', side: null, online: true, bot: false, level: null },
        { nickname: 'Duda', side: null, online: true, bot: false, level: null },
      ],
      arena: {
        queue: [2, 3],
        wins: [2, 1, 0, 0],
        ranking: [
          { seat: 0, wins: 2 },
          { seat: 1, wins: 1 },
        ],
        streak: { X: 2, O: 0 },
      },
      ...extra,
    });

  it('offers the Arena as a game type in the lobby, and the host picks it', () => {
    const { context, sendCommand } = harness(player, lobby(), hostPrivate);
    mountGameController(document.body, context);
    [...document.querySelectorAll('button')].find((node) => node.textContent === 'Arena')?.click();
    expect(sendCommand).toHaveBeenCalledWith('tictaccrazy.mode.set', { mode: 'arena' });
  });

  it('leaves Powers out of the Arena, and the Arena out of Powers', () => {
    const arenaLobby = harness(player, lobby({ mode: 'arena' }), hostPrivate);
    mountGameController(document.body, arenaLobby.context);
    const labels = () => [...document.querySelectorAll('button')].map((node) => node.textContent);
    expect(labels()).not.toContain('Powers');
    document.body.replaceChildren();
    const powersLobby = harness(player, lobby({ game: 'powers' }), hostPrivate);
    mountGameController(document.body, powersLobby.context);
    expect(labels()).not.toContain('Arena');
  });

  it('shows who waits and the ranking during the match', () => {
    const { context } = harness(player, four(), hostPrivate);
    mountGameController(document.body, context);
    expect(document.querySelector('.vm-arena-queue')?.textContent).toBe(
      'Waiting for the table: Caio, Duda',
    );
    expect([...document.querySelectorAll('.vm-arena-row')].map((row) => row.textContent)).toEqual([
      'Ana 2 wins',
      'Bia 1 win',
    ]);
  });

  it('says who won the match, and gives the host the next-match button in the result', () => {
    const result = four({
      phase: 'finished',
      turn: null,
      winner: { team: 'X', cells: [0, 1, 2, 3] },
      turnEndsInMs: 8_000,
    });
    const host = harness(player, result, hostPrivate);
    mountGameController(document.body, host.context);
    expect(document.body.textContent).toContain('Team X wins the match!');
    expect(document.body.textContent).toContain('Next match in 8 s');
    const next = [...document.querySelectorAll('button')].find(
      (node) => node.textContent === 'Next match',
    );
    next?.click();
    expect(host.sendCommand).toHaveBeenCalledWith('tictaccrazy.match.next', {});
  });

  it('shows nothing of it outside the Arena', () => {
    const { context } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    expect(document.querySelector('.vm-arena')).toBeNull();
  });
});

describe('match layout', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };

  it('groups the match into head, a panel per team, board and foot, so a wide screen can set the board between the panels', () => {
    const { context } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    const wrapper = document.querySelector('.vm-match');
    expect([...(wrapper?.children ?? [])].map((node) => node.className.split(' ')[0])).toEqual([
      'vm-match-head',
      'vm-match-team',
      'vm-match-board',
      'vm-match-team',
      'vm-match-foot',
    ]);
    expect(wrapper?.querySelector('.vm-match-head .vm-headline')).not.toBeNull();
    expect(wrapper?.querySelector('.vm-match-board .vm-board')).not.toBeNull();
    expect(wrapper?.querySelector('.vm-match-foot [role="switch"]')).not.toBeNull();
  });

  it('keeps the host controls in the foot with the switches', () => {
    const { context } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    expect(document.querySelector('.vm-match-foot .vm-host-controls')).not.toBeNull();
  });
});

describe('reaction chips', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };

  it('show a large icon and the name, tinted with the team of who sent it', () => {
    const { context, update } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    update({ publicState: playing({ reactions: [{ seat: 1, reaction: 'fire', n: 1 }] }) });
    const chip = document.querySelector('.vm-reaction-chip');
    expect(chip?.classList.contains('vm-reaction-chip-O')).toBe(true);
    expect(chip?.querySelector('.vm-reaction-emoji')?.textContent).toBe('🔥');
    expect(chip?.querySelector('.vm-reaction-name')?.textContent).toBe('Bia');
    expect(chip?.getAttribute('aria-label')).toBe('Bia: Fire');
  });
});

describe('controls next to the board', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };

  it('keeps the keys of a focused button, menu or reaction for that control, not for the board', () => {
    const { context, sendCommand } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    // An entry is selected on the player's own turn, so Enter or Space on the board would push a mark.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    const controls = [
      document.querySelector<HTMLElement>('.vm-host-menu > summary'),
      document.querySelector<HTMLElement>('[data-reaction="fire"]'),
    ];
    for (const control of controls) {
      expect(control).not.toBeNull();
      for (const key of ['Enter', ' ']) {
        control?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      }
    }
    expect(sendCommand).not.toHaveBeenCalled();
    // The board itself still takes them.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(sendCommand).toHaveBeenCalledTimes(1);
  });

  it('keeps the host menu open when a new state arrives, and closes it with Escape, a press outside or a choice', () => {
    const { context, update } = harness(player, playing(), hostPrivate);
    mountGameController(document.body, context);
    const menu = () => document.querySelector<HTMLDetailsElement>('.vm-host-menu');
    const open = () => {
      const node = menu();
      if (node) node.open = true;
      node?.dispatchEvent(new Event('toggle'));
    };
    open();
    update({ publicState: playing({ turn: 1 }) });
    expect(menu()?.open).toBe(true);

    menu()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu()?.open).toBe(false);

    open();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu()?.open).toBe(false);

    open();
    menu()?.querySelector('button')?.click();
    expect(menu()?.open).toBe(false);
    update({ publicState: playing({ turn: 0 }) });
    expect(menu()?.open).toBe(false);
  });

  it('keeps the reaction cooldown ring where it was when a new state redraws the screen', () => {
    vi.useFakeTimers();
    try {
      const { context, update } = harness(player, playing(), hostPrivate);
      mountGameController(document.body, context);
      const fire = () => document.querySelector<HTMLElement>('[data-reaction="fire"]');
      fire()?.click();
      expect(fire()?.classList.contains('vm-cooling')).toBe(true);
      expect(fire()?.style.getPropertyValue('--vm-cool-delay')).toBe('0ms');
      vi.advanceTimersByTime(500);
      update({ publicState: playing({ turn: 1 }) });
      // The bar was moved, which restarts the animation: it starts 0.5 s into the ring instead.
      expect(fire()?.classList.contains('vm-cooling')).toBe(true);
      expect(fire()?.style.getPropertyValue('--vm-cool-delay')).toBe('-500ms');
      expect(fire()?.style.getPropertyValue('--vm-cool-ms')).toBe('2000ms');
      vi.advanceTimersByTime(1600);
      expect(fire()?.classList.contains('vm-cooling')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('quick modes in the lobby', () => {
  const hostPrivate: GamePrivateState = { index: 0, side: 'X', host: true, hint: null };

  it('names a hand-made combination "Custom" with an element that is not a button', () => {
    const { context } = harness(player, lobby({ size: 5 }), hostPrivate);
    mountGameController(document.body, context);
    const custom = document.querySelector('.vm-preset-custom');
    expect(custom?.tagName).toBe('SPAN');
    expect(custom?.getAttribute('aria-current')).toBe('true');
    expect(button('Custom')).toBeUndefined();
  });

  it('marks the quick mode in use and not "Custom"', () => {
    const { context } = harness(
      player,
      lobby({ size: 3, turnSeconds: 5, mode: 'single', game: 'push' }),
      hostPrivate,
    );
    mountGameController(document.body, context);
    expect(document.querySelector('.vm-preset-custom')?.hasAttribute('aria-current')).toBe(false);
    expect(button('Lightning')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('sends the settings one after another, the game first, and stops at one that is refused', async () => {
    const { context, sendCommand } = harness(
      player,
      lobby({ game: 'ghost', size: 5 }),
      hostPrivate,
    );
    let release: (value: ExperienceUiCommandResult) => void = () => undefined;
    sendCommand.mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    mountGameController(document.body, context);
    button('Lightning')?.click();
    // Only the first one is out until the server answers it.
    expect(sendCommand.mock.calls.map(([command]) => command)).toEqual(['tictaccrazy.game.set']);
    release({ ok: true });
    await vi.waitFor(() => {
      expect(sendCommand.mock.calls.map(([command]) => command)).toEqual([
        'tictaccrazy.game.set',
        'tictaccrazy.size.set',
        'tictaccrazy.time.set',
      ]);
    });

    sendCommand.mockClear();
    sendCommand.mockImplementationOnce(() =>
      Promise.resolve({
        ok: false,
        code: 'FORBIDDEN',
        message: 'refused',
        retryable: false,
      }),
    );
    button('Lightning')?.click();
    await Promise.resolve();
    await Promise.resolve();
    expect(sendCommand).toHaveBeenCalledTimes(1);
  });
});

describe('look of the controls that need words on a phone', () => {
  it('crosses out a blocked entry, and keeps the footer of the phone lobby at the screen edge', () => {
    expect(CSS).toMatch(/\.vm-btn-edge\.vm-blocked::after/);
    expect(CSS).toMatch(/\.vm-lobby-footer \{ position: sticky; bottom: \.75rem;/);
    expect(CSS).not.toContain('vm-has-bar');
  });
});

describe('names of the lines', () => {
  const mount = () => {
    const { context } = harness(player, playing(), { index: 0, side: 'X', host: true, hint: null });
    mountGameController(document.body, context);
  };

  it('letters the rows and numbers the columns on the entries', () => {
    mount();
    const names = (edge: string) =>
      [...document.querySelectorAll(`[data-edge="${edge}"] .vm-edge-name`)].map(
        (node) => node.textContent,
      );
    expect(names('left')).toEqual(['A', 'B', 'C', 'D']);
    expect(names('right')).toEqual(['A', 'B', 'C', 'D']);
    expect(names('top')).toEqual(['1', '2', '3', '4']);
    expect(names('bottom')).toEqual(['1', '2', '3', '4']);
  });

  it('draws them only while the player wants them, and remembers the choice', () => {
    mount();
    const boardNode = () => document.querySelector('.vm-board');
    expect(boardNode()?.classList.contains('vm-board-coords')).toBe(true);
    const toggle = button('Letters and numbers on the board') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-checked')).toBe('true');
    toggle.click();
    expect(boardNode()?.classList.contains('vm-board-coords')).toBe(false);
    document.body.replaceChildren();
    mount();
    expect(boardNode()?.classList.contains('vm-board-coords')).toBe(false);
    window.localStorage.removeItem('tictaccrazy.coordinates');
  });

  it('names the cells for screen readers, with the letter of the row', () => {
    mount();
    expect(document.querySelector('[data-cell="6"]')?.getAttribute('aria-label')).toContain(
      'Row B, column 3',
    );
    expect(
      document.querySelector('[data-edge="left"][data-index="2"]')?.getAttribute('aria-label'),
    ).toBe('from the left, row C');
  });
});
