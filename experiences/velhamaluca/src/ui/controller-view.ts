// The player screen (ADR-0008): player mode when the connection has a seat, host mode when it has host rights,
// both when the owner also plays. Every rule stays on the server: the screen only sends intentions (pick a side,
// push through an edge) and renders what it receives. Host actions (start, back to the lobby) are rendered by the
// platform in the room settings.
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';

import {
  GAME_COMMANDS,
  type Edge,
  type GamePrivateState,
  type GamePublicState,
  type Team,
} from '../contracts.js';
import {
  lineCells,
  moveSelection,
  type NavigationKey,
  type Selection,
} from './controller-model.js';
import { CONFIRM_DIALOG_CSS, confirmDialog } from './confirm-dialog.js';
import { el } from './dom.js';
import { PALETTE_CSS } from './palette.js';

type Context = ExperienceUiContext<GamePublicState, GamePrivateState>;

const TEAMS: readonly Team[] = ['X', 'O'];

/** Arrow drawn on each edge: the direction the line is pushed. */
const ARROW: Record<Edge, string> = { left: '▶', right: '◀', top: '▼', bottom: '▲' };

const CSS = `${PALETTE_CSS}${CONFIRM_DIALOG_CSS}
.vm-root { --me: var(--vm-border); position: absolute; inset: 0; display: flex; flex-direction: column;
  align-items: center; gap: 2rem; padding: 2rem 1rem; overflow: auto; background: var(--vm-bg);
  color: var(--vm-text); font-family: system-ui, sans-serif; border-top: 6px solid var(--me); }
.vm-me-X { --me: var(--vm-stripe-x); }
.vm-me-O { --me: var(--vm-stripe-o); }
.vm-muted { color: var(--vm-text-muted); margin: 0; }
.vm-headline { font-size: 1.5rem; font-weight: 700; margin: 0; text-align: center; }
.vm-btn { border: 2px solid var(--vm-border); border-radius: .75rem; background: var(--vm-raised);
  color: var(--vm-text); font-weight: 600; cursor: pointer; padding: .5rem 1rem; font-size: 1rem;
  touch-action: manipulation;
  transition: background-color .15s, border-color .15s, transform .1s, box-shadow .15s; }
.vm-btn:hover:not(:disabled) { background: var(--vm-hover); border-color: var(--vm-border-strong);
  transform: translateY(-1px); box-shadow: 0 .25rem .75rem var(--vm-shadow); }
.vm-btn:active:not(:disabled) { background: var(--vm-press); transform: translateY(1px) scale(.97);
  box-shadow: none; }
.vm-btn:focus-visible { outline: 3px solid var(--vm-highlight); outline-offset: 2px; }
.vm-btn-primary { background: var(--vm-primary); color: var(--vm-on-primary); border-color: var(--vm-primary); }
.vm-btn-primary:hover:not(:disabled) { background: var(--vm-primary); border-color: var(--vm-primary);
  filter: brightness(1.15); }
.vm-btn-primary:active:not(:disabled) { background: var(--vm-primary); filter: brightness(.9); }
.vm-btn:disabled { opacity: .4; cursor: default; }
@media (prefers-reduced-motion: reduce) {
  .vm-btn, .vm-btn:hover:not(:disabled), .vm-btn:active:not(:disabled) { transition: none; transform: none; }
}
.vm-lobby { display: flex; flex-direction: column; align-items: center; gap: 2rem; width: 100%;
  margin-block: auto; }
.vm-sides { display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem; width: min(100%, 32rem); }
.vm-side { display: grid; gap: 1rem; align-content: start; justify-items: center; text-align: center;
  padding: 1.5rem 1rem; border-radius: 1rem; border: 3px solid var(--vm-border); background: var(--vm-surface); }
.vm-side-X { border-top-color: var(--vm-stripe-x); }
.vm-side-O { border-top-color: var(--vm-stripe-o); }
.vm-side h2 { margin: 0; font-size: 1.25rem; }
.vm-players { margin: 0; padding: 0; list-style: none; display: grid; gap: .5rem; justify-items: center; }
.vm-host-controls { display: flex; flex-wrap: wrap; justify-content: center; gap: 1rem; }
.vm-offline { opacity: .5; }
.vm-board { --size: 6; display: grid; grid-template-columns: repeat(var(--size), minmax(0, 1fr)); gap: .5rem;
  width: min(100%, 28rem); aspect-ratio: 1; padding: 1rem; border-radius: 1.25rem; background: var(--vm-surface);
  box-shadow: 0 0 0 2px var(--vm-border); }
.vm-cell { display: grid; place-items: center; border-radius: .5rem; background: var(--vm-cell); font-size: 2rem;
  font-weight: 800; aspect-ratio: 1; transition: background-color .2s, border-radius .2s; }
.vm-mark-X { color: var(--vm-x); }
.vm-mark-O { color: var(--vm-o); border-radius: 50%; }
.vm-timer { font-size: 1.75rem; font-weight: 500; margin: 0; padding: .25rem 1.25rem; border-radius: 999px;
  background: var(--vm-raised); box-shadow: 0 0 0 2px var(--vm-border); font-variant-numeric: tabular-nums;
  transition: color .2s, box-shadow .2s; }
.vm-timer-urgent { font-weight: 700; color: var(--vm-danger); background: var(--vm-danger-soft);
  box-shadow: 0 0 0 2px var(--vm-danger); }
.vm-notice { color: var(--vm-highlight); margin: 0; text-align: center; font-weight: 600; }
.vm-selected { background: var(--vm-highlight-soft); border-color: var(--vm-highlight); }
.vm-ghost-X { color: var(--vm-x); }
.vm-ghost-O { color: var(--vm-o); }
.vm-line { background: var(--vm-line); animation: vm-pulse .9s ease-in-out infinite alternate; }
@keyframes vm-pulse { to { filter: brightness(1.12); } }
@keyframes vm-pop { 0% { transform: scale(.6); } 70% { transform: scale(1.12); } 100% { transform: scale(1); } }
.vm-new { animation: vm-pop .35s ease-out; }
@keyframes vm-from-left { from { transform: translateX(-100%); } }
@keyframes vm-from-right { from { transform: translateX(100%); } }
@keyframes vm-from-top { from { transform: translateY(-100%); } }
@keyframes vm-from-bottom { from { transform: translateY(100%); } }
.vm-slide-left { animation: vm-from-left .3s cubic-bezier(.2, .8, .3, 1); }
.vm-slide-right { animation: vm-from-right .3s cubic-bezier(.2, .8, .3, 1); }
.vm-slide-top { animation: vm-from-top .3s cubic-bezier(.2, .8, .3, 1); }
.vm-slide-bottom { animation: vm-from-bottom .3s cubic-bezier(.2, .8, .3, 1); }
@media (prefers-reduced-motion: reduce) {
  .vm-slide-left, .vm-slide-right, .vm-slide-top, .vm-slide-bottom, .vm-line, .vm-new { animation: none; }
}
.vm-win, .vm-win.vm-line { outline: 4px solid var(--vm-highlight); background: var(--vm-win-soft); animation: none; }
.vm-edge { padding: 0; font-size: 1.25rem; min-height: 2.5rem; }
`;

export function mountGameController(element: HTMLElement, context: Context): () => void {
  const doc = element.ownerDocument;
  const { t, viewer } = context;
  const isPlayer = viewer.participantId !== null;

  const unmounted = new AbortController();
  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'vm-root');
  root.dataset.testid = 'velhamaluca-controller';
  element.append(style, root);

  // The server publishes the time left at the moment of each state; the screen counts down from when it received it.
  let anchorState: GamePublicState | null = null;
  let anchorAt = 0;
  let countdown: HTMLElement | null = null;
  // The last move already drawn: a move slides its line once, not again on every later state or on the first render.
  let drawnMove: string | null | undefined;

  function secondsLeft(state: GamePublicState): number {
    const left = (state.turnEndsInMs ?? 0) - (Date.now() - anchorAt);
    return Math.ceil(Math.max(0, left) / 1000);
  }

  const URGENT_SECONDS = 6;

  function paintCountdown(state: GamePublicState): void {
    if (!countdown) return;
    countdown.textContent = countdownText(state);
    countdown.classList.toggle('vm-timer-urgent', secondsLeft(state) <= URGENT_SECONDS);
  }

  function countdownText(state: GamePublicState): string {
    return t('velhamaluca.game.timeLeft', { seconds: secondsLeft(state) });
  }

  // Choosing the move: the cursor over an entry or the arrow keys select it, a click or Enter confirms. The selection
  // changes the existing nodes in place, because rebuilding the board under the cursor would lose the click.
  let selection: Selection | null = null;
  let moveAllowed = false;
  let boardSize = 0;
  let mySide: Team | null = null;
  let entryButtons = new Map<string, HTMLButtonElement>();
  let cellNodes: HTMLElement[] = [];

  const entryKey = (edge: Edge, index: number) => `${edge}:${String(index)}`;

  function applySelection(): void {
    const lit = new Set(selection && moveAllowed ? lineCells(selection, boardSize) : []);
    const selectedKey = selection ? entryKey(selection.edge, selection.index) : null;
    for (const [key, button] of entryButtons) {
      const on = moveAllowed && key === selectedKey;
      button.classList.toggle('vm-selected', on);
      button.classList.toggle('vm-ghost-X', on && mySide === 'X');
      button.classList.toggle('vm-ghost-O', on && mySide === 'O');
      button.textContent = on && mySide ? mySide : ARROW[button.dataset['edge'] as Edge];
    }
    cellNodes.forEach((cell, at) => cell.classList.toggle('vm-line', lit.has(at)));
  }

  function select(next: Selection): void {
    if (!moveAllowed) return;
    selection = next;
    applySelection();
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (!moveAllowed || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Enter' || event.key === ' ') {
      if (!selection) return;
      event.preventDefault();
      sendPush(selection.edge, selection.index);
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    select(moveSelection(selection, event.key as NavigationKey, boardSize));
  };
  doc.defaultView?.addEventListener('keydown', onKeyDown);

  function sendMatchControl(command: string): void {
    void context.sendCommand(command, {});
  }

  /** Asks before an action that ends the match for everyone, then sends the command. */
  function confirmThenSend(key: string, command: string): void {
    void confirmDialog(
      element,
      {
        title: t(`velhamaluca.host.${key}ConfirmTitle`),
        body: t(`velhamaluca.host.${key}ConfirmBody`),
        confirmLabel: t(`velhamaluca.host.${key}Confirm`),
        cancelLabel: t('velhamaluca.dialog.cancel'),
      },
      unmounted.signal,
    ).then((confirmed) => {
      if (confirmed) sendMatchControl(command);
    });
  }

  function sendSide(side: Team): void {
    void context.sendCommand(GAME_COMMANDS.chooseSide, { side });
  }

  function sendPush(edge: Edge, index: number): void {
    void context.sendCommand(GAME_COMMANDS.push, { edge, index });
  }

  function renderLobby(state: GamePublicState, myIndex: number, isHost: boolean): HTMLElement[] {
    const mySide = state.players[myIndex]?.side ?? null;
    const sides = el(doc, 'div', 'vm-sides');
    for (const team of TEAMS) {
      const column = el(doc, 'section', `vm-side vm-side-${team}`);
      column.append(el(doc, 'h2', '', t(`velhamaluca.lobby.side${team}`)));
      const list = el(doc, 'ul', 'vm-players');
      state.players.forEach((player, index) => {
        if (player.side !== team) return;
        const label = [
          player.nickname,
          index === myIndex ? t('velhamaluca.lobby.you') : '',
          index === 0 ? t('velhamaluca.lobby.host') : '',
          player.online ? '' : t('velhamaluca.lobby.offline'),
        ]
          .filter(Boolean)
          .join(' ');
        list.append(el(doc, 'li', player.online ? '' : 'vm-offline', label));
      });
      column.append(list);
      if (isPlayer) {
        const join = el(doc, 'button', 'vm-btn', t('velhamaluca.lobby.join'));
        join.type = 'button';
        join.disabled = mySide === team;
        join.addEventListener('click', () => {
          sendSide(team);
        });
        column.append(join);
      }
      sides.append(column);
    }
    const waiting = state.players.filter((player) => player.side === null);
    const status = el(
      doc,
      'p',
      'vm-headline',
      state.startRefusal
        ? t(`velhamaluca.lobby.${state.startRefusal}`)
        : t('velhamaluca.lobby.ready'),
    );
    const nodes: HTMLElement[] = [
      el(doc, 'h1', 'vm-headline', t('velhamaluca.lobby.title')),
      sides,
    ];
    if (waiting.length > 0) {
      nodes.push(
        el(
          doc,
          'p',
          'vm-muted',
          `${t('velhamaluca.lobby.noSide')}: ${waiting.map((player) => player.nickname).join(', ')}`,
        ),
      );
    }
    nodes.push(status);
    if (isHost) {
      const start = el(doc, 'button', 'vm-btn', t('velhamaluca.lobby.start'));
      start.type = 'button';
      start.disabled = state.startRefusal !== null;
      start.addEventListener('click', () => {
        sendMatchControl(GAME_COMMANDS.start);
      });
      nodes.push(start);
    }
    if (state.notice) {
      nodes.push(el(doc, 'p', 'vm-notice', t(`velhamaluca.lobby.notice.${state.notice}`)));
    }
    return nodes;
  }

  /** The lobby in one block that centres itself in the free height; `margin-block: auto` never cuts the top. */
  function lobbyBlock(nodes: HTMLElement[]): HTMLElement {
    const block = el(doc, 'div', 'vm-lobby');
    block.append(...nodes);
    return block;
  }

  function entryButton(edge: Edge, index: number, canMove: boolean): HTMLButtonElement {
    const button = el(doc, 'button', 'vm-btn vm-edge', ARROW[edge]);
    button.type = 'button';
    button.dataset.edge = edge;
    button.dataset.index = String(index);
    button.setAttribute('aria-label', t(`velhamaluca.game.edge.${edge}`, { number: index + 1 }));
    button.disabled = !canMove;
    button.addEventListener('click', () => {
      sendPush(edge, index);
    });
    button.addEventListener('pointerenter', () => {
      select({ edge, index });
    });
    entryButtons.set(entryKey(edge, index), button);
    return button;
  }

  function renderBoard(state: GamePublicState, canMove: boolean): HTMLElement {
    const { size } = state;
    entryButtons = new Map();
    cellNodes = [];
    boardSize = size;
    moveAllowed = canMove;
    const board = el(doc, 'div', 'vm-board');
    board.style.setProperty('--size', String(size + 2));
    board.setAttribute('role', 'group');
    const winning = new Set(state.winner?.cells ?? []);
    const moveKey = state.lastMove ? JSON.stringify(state.lastMove) : null;
    const sliding =
      state.lastMove && drawnMove !== undefined && moveKey !== drawnMove
        ? new Set(lineCells(state.lastMove, size))
        : new Set<number>();
    drawnMove = moveKey;
    const entryCell = state.lastMove
      ? (lineCells(state.lastMove, size)[
          state.lastMove.edge === 'left' || state.lastMove.edge === 'top' ? 0 : size - 1
        ] ?? -1)
      : -1;
    const corner = () => el(doc, 'span');
    // Row of top entries.
    board.append(corner());
    for (let col = 0; col < size; col += 1) board.append(entryButton('top', col, canMove));
    board.append(corner());
    for (let row = 0; row < size; row += 1) {
      board.append(entryButton('left', row, canMove));
      for (let col = 0; col < size; col += 1) {
        const at = row * size + col;
        const mark = state.board[at] ?? null;
        const cell = el(
          doc,
          'div',
          `vm-cell${mark ? ` vm-mark-${mark}` : ''}${winning.has(at) ? ' vm-win' : ''}${
            sliding.has(at) ? ` vm-slide-${state.lastMove?.edge ?? 'left'}` : ''
          }${sliding.has(at) && at === entryCell ? ' vm-new' : ''}`,
          mark ?? '',
        );
        cell.dataset.cell = String(at);
        cellNodes.push(cell);
        cell.setAttribute(
          'aria-label',
          t('velhamaluca.game.cell', {
            row: row + 1,
            column: col + 1,
            mark: mark ?? t('velhamaluca.game.empty'),
          }),
        );
        board.append(cell);
      }
      board.append(entryButton('right', row, canMove));
    }
    board.append(corner());
    for (let col = 0; col < size; col += 1) board.append(entryButton('bottom', col, canMove));
    board.append(corner());
    return board;
  }

  function renderMatch(state: GamePublicState, myIndex: number, isHost: boolean): HTMLElement[] {
    const me = state.players[myIndex];
    const myTurn = state.phase === 'playing' && myIndex >= 0 && state.turn === myIndex;
    const mover = state.turn === null ? undefined : state.players[state.turn];
    let headline: string;
    if (state.winner) headline = t('velhamaluca.game.win', { team: state.winner.team });
    else if (isPlayer && me && me.side === null) headline = t('velhamaluca.game.watching');
    else if (myTurn) headline = t('velhamaluca.game.yourTurn');
    else headline = t('velhamaluca.game.turnOf', { nickname: mover?.nickname ?? '' });
    const nodes: HTMLElement[] = [el(doc, 'p', 'vm-headline', headline)];
    if (me?.side)
      nodes.push(el(doc, 'p', 'vm-muted', t('velhamaluca.game.team', { team: me.side })));
    if (state.phase === 'playing' && state.turnEndsInMs !== null) {
      countdown = el(doc, 'p', 'vm-timer', countdownText(state));
      countdown.setAttribute('role', 'timer');
      countdown.classList.toggle('vm-timer-urgent', secondsLeft(state) <= URGENT_SECONDS);
      nodes.push(countdown);
    }
    mySide = me?.side ?? null;
    nodes.push(renderBoard(state, myTurn));
    if (!myTurn) selection = null;
    applySelection();
    if (isHost) {
      const controls = el(doc, 'div', 'vm-host-controls');
      const restart = el(doc, 'button', 'vm-btn', t('velhamaluca.host.restart'));
      restart.type = 'button';
      restart.addEventListener('click', () => {
        confirmThenSend('restart', GAME_COMMANDS.restart);
      });
      const back = el(doc, 'button', 'vm-btn', t('velhamaluca.host.backToLobby'));
      back.type = 'button';
      back.addEventListener('click', () => {
        confirmThenSend('backToLobby', GAME_COMMANDS.backToLobby);
      });
      controls.append(restart, back);
      nodes.push(controls);
    }
    return nodes;
  }

  const render = () => {
    const snapshot = context.getSnapshot();
    const state = snapshot.publicState;
    const nodes: HTMLElement[] = [];
    countdown = null;
    moveAllowed = false;
    entryButtons = new Map();
    cellNodes = [];
    if (state !== anchorState) {
      anchorState = state;
      anchorAt = Date.now();
    }
    if (state) {
      const myIndex = snapshot.privateState?.index ?? -1;
      const isHost = snapshot.privateState?.host === true;
      nodes.push(
        ...(state.phase === 'lobby'
          ? [lobbyBlock(renderLobby(state, myIndex, isHost))]
          : renderMatch(state, myIndex, isHost)),
      );
    }
    if (!isPlayer && viewer.isHost) {
      nodes.push(el(doc, 'p', 'vm-muted', t('velhamaluca.game.hostOnly')));
    }
    const mine = snapshot.privateState?.side ?? null;
    root.className = `vm-root${mine ? ` vm-me-${mine}` : ''}`;
    root.replaceChildren(...nodes);
  };
  const unsubscribe = context.subscribe(render);
  render();
  const tick = setInterval(() => {
    if (anchorState) paintCountdown(anchorState);
  }, 250);

  return () => {
    unmounted.abort();
    clearInterval(tick);
    doc.defaultView?.removeEventListener('keydown', onKeyDown);
    unsubscribe();
    style.remove();
    root.remove();
  };
}
