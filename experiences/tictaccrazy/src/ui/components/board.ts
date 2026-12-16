// The board with its entries around it: draws the marks, the winning line and the slide of the last move, and owns
// the choice of the move (cursor over an entry or arrow keys select, click or Enter and Space confirm). The selection
// changes the existing nodes in place, because rebuilding the board under the cursor would lose the click.
import type { Edge, GamePublicState, Hint, Team } from '../../contracts.js';
import { push, type Entry } from '../../rules/board.js';
import {
  lineCells,
  moveSelection,
  type NavigationKey,
  type Selection,
} from '../controller-model.js';
import { el } from '../dom.js';
import type { Translate } from '../types.js';
import { columnNumber, rowLetter } from '../coordinates.js';
import { button } from './button.js';

/** Arrow drawn on each edge: the direction the line is pushed. */
const ARROW: Record<Edge, string> = { left: '▶', right: '◀', top: '▼', bottom: '▲' };
const ARROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

export const BOARD_CSS = `
.vm-board { --size: 6; display: grid; grid-template-columns: repeat(var(--size), minmax(0, 1fr)); gap: .5rem;
  width: min(100%, 28rem); aspect-ratio: 1; padding: 1rem; border-radius: 1.5rem; background: var(--vm-surface);
  box-shadow: 0 0 0 2px var(--vm-border); }
/* The marks are drawn (thick X and ring) from the cell's colour; the letter stays in the cell for screen readers. */
.vm-board-push { grid-template-columns: .62fr repeat(var(--n), minmax(0, 1fr)) .62fr; grid-template-rows: .62fr repeat(var(--n), minmax(0, 1fr)) .62fr; }
.vm-cell { position: relative; display: grid; place-items: center; border-radius: .75rem; background: var(--vm-cell);
  font-size: 0; font-weight: 800; aspect-ratio: 1; transition: background-color .2s; }
.vm-cell.vm-mark-X::before, .vm-cell.vm-preview-X::before, .vm-cell.vm-mark-O::before, .vm-cell.vm-preview-O::before {
  content: ''; position: absolute; inset: 18%; background: currentColor; -webkit-mask: var(--vm-draw) center / contain no-repeat;
  mask: var(--vm-draw) center / contain no-repeat; }
.vm-cell.vm-mark-X::before, .vm-cell.vm-preview-X::before { --vm-draw: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M4.5 4.5l15 15M19.5 4.5l-15 15' stroke='%23000' stroke-width='4.4' stroke-linecap='round' fill='none'/%3E%3C/svg%3E"); }
.vm-cell.vm-mark-O::before, .vm-cell.vm-preview-O::before { --vm-draw: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Ccircle cx='12' cy='12' r='7.6' stroke='%23000' stroke-width='4.4' fill='none'/%3E%3C/svg%3E"); }
/* A preview replaces the mark under it: its shape wins over the mark's. */
.vm-cell.vm-cell.vm-preview-X::before { --vm-draw: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M4.5 4.5l15 15M19.5 4.5l-15 15' stroke='%23000' stroke-width='4.4' stroke-linecap='round' fill='none'/%3E%3C/svg%3E"); }
.vm-cell.vm-cell.vm-preview-O::before { --vm-draw: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Ccircle cx='12' cy='12' r='7.6' stroke='%23000' stroke-width='4.4' fill='none'/%3E%3C/svg%3E"); }
.vm-mark-X { color: var(--vm-x); }
.vm-mark-O { color: var(--vm-o); }
.vm-pickable { cursor: pointer; outline: 2px dashed var(--vm-border-strong); outline-offset: -2px; }
.vm-pickable:focus-visible { outline: 3px solid var(--vm-highlight); }
.vm-picked { outline: 3px solid var(--vm-highlight); outline-offset: -3px; background: var(--vm-highlight-soft); }
.vm-hint { outline: 3px dashed var(--vm-highlight); outline-offset: 2px; background: var(--vm-highlight-soft); }
.vm-board .vm-edge-mark { font-size: 0; }
/* The name of each line (a letter for a row, a number for a column) shows only while the player wants it. */
.vm-board .vm-edge-name { display: none; position: absolute; font-size: .8rem; font-weight: 800; line-height: 1; color: var(--vm-text-muted); }
.vm-board-coords .vm-edge-name { display: block; }
.vm-board-coords .vm-btn-edge[data-edge='left'] .vm-edge-name, .vm-board-coords .vm-btn-edge[data-edge='right'] .vm-edge-name {
  top: .3rem; left: 0; right: 0; text-align: center; }
.vm-board-coords .vm-btn-edge[data-edge='top'] .vm-edge-name, .vm-board-coords .vm-btn-edge[data-edge='bottom'] .vm-edge-name {
  left: .35rem; top: 0; bottom: 0; display: flex; align-items: center; }
.vm-board-mine-X .vm-btn-edge:not(:disabled) .vm-edge-name { color: var(--vm-x); }
.vm-board-mine-O .vm-btn-edge:not(:disabled) .vm-edge-name { color: var(--vm-o); }
.vm-board .vm-btn-edge.vm-selected .vm-edge-name { color: var(--vm-on-gold); }
.vm-board-coords .vm-btn-edge::before { width: 1.2rem; height: 1.2rem; }
.vm-board-coords .vm-btn-edge[data-edge='left']::before, .vm-board-coords .vm-btn-edge[data-edge='right']::before { inset: 1.1rem 0 0 0; }
.vm-board-coords .vm-btn-edge[data-edge='top']::before, .vm-board-coords .vm-btn-edge[data-edge='bottom']::before { inset: 0 0 0 1.2rem; }
/* The Ghost board has no entries: its letters and numbers sit in the padding, on grids with the board's own gap. */
.vm-board-open { position: relative; }
.vm-coords { display: none; position: absolute; gap: .5rem; pointer-events: none; font-size: .8rem; font-weight: 800; line-height: 1;
  color: var(--vm-text-muted); }
.vm-board-coords .vm-coords { display: grid; }
.vm-coords > span { display: grid; place-items: center; }
.vm-coords-cols { top: .1rem; left: 1rem; right: 1rem; height: .8rem; grid-auto-flow: column; grid-auto-columns: 1fr; }
.vm-coords-rows { left: .1rem; top: 1rem; bottom: 1rem; width: .8rem; grid-auto-flow: row; grid-auto-rows: 1fr; }
/* The entries: quiet while it is not my turn, in my team's colour while it is. */
.vm-board .vm-btn-edge { position: relative; min-height: 0; aspect-ratio: auto; font-size: 0; color: var(--vm-text-muted);
  background: transparent; border: 2px solid var(--vm-border); border-radius: .75rem; box-shadow: none; }
.vm-board .vm-btn-edge:disabled { opacity: .55; border-style: dashed; }
.vm-board .vm-btn-edge.vm-blocked { opacity: 1; color: var(--vm-danger); border: 2px solid var(--vm-danger);
  background: var(--vm-danger-soft); }
/* A blocked entry is crossed out: it can be seen on a screen that has no hover or tooltip. */
.vm-board .vm-btn-edge.vm-blocked::after { content: ''; position: absolute; inset: 0; margin: auto; width: 3px; height: 70%;
  border-radius: 2px; background: var(--vm-danger); transform: rotate(45deg); }
.vm-board .vm-btn-edge::before { content: ''; position: absolute; inset: 0; margin: auto; width: 1.5rem; height: 1.5rem; background: currentColor;
  -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M4 12h15M13 6l6 6-6 6' stroke='%23000' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round' fill='none'/%3E%3C/svg%3E") center / contain no-repeat;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M4 12h15M13 6l6 6-6 6' stroke='%23000' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round' fill='none'/%3E%3C/svg%3E") center / contain no-repeat; }
.vm-board .vm-btn-edge[data-edge='right']::before { transform: rotate(180deg); }
.vm-board .vm-btn-edge[data-edge='top']::before { transform: rotate(90deg); }
.vm-board .vm-btn-edge[data-edge='bottom']::before { transform: rotate(-90deg); }
.vm-board-mine-X .vm-btn-edge:not(:disabled) { color: var(--vm-x); border-color: var(--vm-x); background: var(--vm-x-soft); }
.vm-board-mine-O .vm-btn-edge:not(:disabled) { color: var(--vm-o); border-color: var(--vm-o); background: var(--vm-o-soft); }
.vm-board .vm-btn-edge:hover:not(:disabled), .vm-board .vm-btn-edge:active:not(:disabled) { transform: none; box-shadow: none; }
.vm-board .vm-btn-edge.vm-selected, .vm-board .vm-btn-edge.vm-selected:hover:not(:disabled) {
  background: var(--vm-gold); border-color: var(--vm-gold); color: var(--vm-on-gold); box-shadow: 0 .25rem 0 var(--vm-gold-edge); }
.vm-ghost-X, .vm-ghost-O { color: var(--vm-on-gold); }
.vm-line { background: var(--vm-line); animation: vm-pulse .9s ease-in-out infinite alternate; }
@keyframes vm-pulse { to { filter: brightness(1.12); } }
@keyframes vm-pop { 0% { transform: scale(.6); } 70% { transform: scale(1.12); } 100% { transform: scale(1); } }
.vm-new { animation: vm-pop .35s ease-out; }
@keyframes vm-from-left { from { transform: translateX(calc(-100% * var(--vm-travel, 1))); } }
@keyframes vm-from-right { from { transform: translateX(calc(100% * var(--vm-travel, 1))); } }
@keyframes vm-from-top { from { transform: translateY(calc(-100% * var(--vm-travel, 1))); } }
@keyframes vm-from-bottom { from { transform: translateY(calc(100% * var(--vm-travel, 1))); } }
.vm-slide-left { animation: vm-from-left .3s cubic-bezier(.2, .8, .3, 1); }
.vm-slide-right { animation: vm-from-right .3s cubic-bezier(.2, .8, .3, 1); }
.vm-slide-top { animation: vm-from-top .3s cubic-bezier(.2, .8, .3, 1); }
.vm-slide-bottom { animation: vm-from-bottom .3s cubic-bezier(.2, .8, .3, 1); }
@media (prefers-reduced-motion: reduce) {
  .vm-slide-left, .vm-slide-right, .vm-slide-top, .vm-slide-bottom, .vm-line, .vm-new { animation: none; }
}
.vm-preview-X { color: color-mix(in srgb, var(--vm-x) 45%, transparent); }
.vm-preview-O { color: color-mix(in srgb, var(--vm-o) 45%, transparent); }
/* The winning line glows in gold. */
.vm-win, .vm-win.vm-line { outline: 4px solid var(--vm-gold); outline-offset: -4px; background: var(--vm-win-soft); animation: none;
  box-shadow: 0 0 1.25rem color-mix(in srgb, var(--vm-gold) 65%, transparent); }
`;

export interface BoardOptions {
  state: GamePublicState;
  /** Whether this screen may push now (my turn). */
  canMove: boolean;
  /** The side of this player, drawn as the ghost mark on the selected entry. */
  mySide: Team | null;
  /** Slide the last move's line: false on the first render and when the move was already drawn. */
  animate: boolean;
  /** The entry selected before a redraw, so the selection survives a new state. */
  selection: Selection | null;
  /** Whether the preview of the move (faded marks and the highlighted line) is drawn. */
  preview: boolean;
  t: Translate;
  onPush: (edge: Edge, index: number) => void;
  /** The partner of the player of the turn may point at an entry without pushing it. */
  canHint: boolean;
  /** The entry the player or their partner pointed at for this turn. */
  hint: Hint | null;
  onHint: (hint: Hint) => void;
  /**
   * Powers game: the player is aiming a power. The board then takes cells (`mode: 'cell'`, only marked ones) or
   * entries (`mode: 'entry'`) and reports each pick; pushing is off meanwhile.
   */
  pick?: {
    mode: 'cell' | 'entry';
    /** The cells that can be picked now (cell mode). */
    pickableCells: number[];
    chosenCells: number[];
    chosenEntries: Entry[];
    onPick: (target: { cell: number } | { edge: Edge; index: number }) => void;
  } | null;
}

export interface Board {
  node: HTMLElement;
  selection(): Selection | null;
  /** Turns the preview on or off in place, keeping the selected entry. */
  setPreview(on: boolean): void;
  /** Handles a key press; returns true when the board used it. */
  handleKey(event: KeyboardEvent): boolean;
}

/** A move that pushed a line: the edge and the row or column are known. */
type PushMove = Omit<NonNullable<GamePublicState['lastMove']>, 'edge' | 'index'> & {
  edge: Edge;
  index: number;
};

function asPush(move: GamePublicState['lastMove']): PushMove | null {
  return move && move.edge !== null && move.index !== null ? (move as PushMove) : null;
}

/** How many cells the new mark travelled from the entry cell to where it landed (1 for a classic push). */
function travelledCells(move: PushMove, size: number): number {
  const line = lineCells(move, size);
  const entryAt = move.edge === 'left' || move.edge === 'top' ? 0 : size - 1;
  return Math.max(1, Math.abs(line.indexOf(move.landedAt) - entryAt));
}

const entryKey = (edge: Edge, index: number) => `${edge}:${String(index)}`;

export function createBoard(doc: Document, options: BoardOptions): Board {
  const { state, mySide, t } = options;
  const picking = options.pick ?? null;
  // While a power is aimed, the board does not push or preview: it only takes the targets.
  const canMove = options.canMove && !picking;
  const { size } = state;
  let selection = canMove ? options.selection : null;
  let preview = options.preview;
  const entries = new Map<string, HTMLButtonElement>();
  /** Entries the team already used twice in a row: they cannot be pushed, selected or previewed. */
  const blocked = new Set(state.blockedEntries.map(({ edge, index }) => entryKey(edge, index)));
  const isBlocked = (pick: Selection) => blocked.has(entryKey(pick.edge, pick.index));
  const cells: HTMLElement[] = [];

  function paintSelection(): void {
    const previewing = selection && canMove && preview && !isBlocked(selection) ? selection : null;
    const lit = new Set(previewing ? lineCells(previewing, size) : []);
    // The preview is the rule itself applied to the board: every cell the push changes shows its new mark faded.
    const after =
      previewing && mySide
        ? push(state.board, size, mySide, previewing, state.pushStyle).board
        : null;
    const selectedKey = selection ? entryKey(selection.edge, selection.index) : null;
    for (const [key, entry] of entries) {
      const on = canMove && key === selectedKey && !blocked.has(key);
      entry.classList.toggle('vm-selected', on);
      entry.classList.toggle('vm-ghost-X', on && mySide === 'X');
      entry.classList.toggle('vm-ghost-O', on && mySide === 'O');
      const mark = entry.querySelector('.vm-edge-mark');
      if (mark) mark.textContent = on && mySide ? mySide : ARROW[entry.dataset['edge'] as Edge];
    }
    cells.forEach((cell, at) => {
      cell.classList.toggle('vm-line', lit.has(at));
      // The preview: the faded mark each changed cell will hold, in place of what is there now.
      const next = after && lit.has(at) && after[at] !== state.board[at] ? after[at] : null;
      for (const team of ['X', 'O'] as const) {
        cell.classList.toggle(`vm-preview-${team}`, next === team);
      }
      cell.textContent = next ?? state.board[at] ?? '';
    });
  }

  function select(next: Selection): void {
    if (!canMove) return;
    selection = next;
    paintSelection();
  }

  function entry(edge: Edge, index: number): HTMLButtonElement {
    const node = button(doc, {
      label: ARROW[edge],
      variant: 'edge',
      disabled: picking
        ? picking.mode !== 'entry' || blocked.has(entryKey(edge, index))
        : (!canMove && !options.canHint) || blocked.has(entryKey(edge, index)),
      onClick: () => {
        if (picking) picking.onPick({ edge, index });
        else if (canMove) options.onPush(edge, index);
        else options.onHint({ edge, index });
      },
    });
    node.dataset.edge = edge;
    node.dataset.index = String(index);
    // The arrow (or the ghost mark) and the name of the line the entry pushes, to read aloud: a letter or a number.
    const sideways = edge === 'left' || edge === 'right';
    node.replaceChildren(
      el(doc, 'span', 'vm-edge-mark', ARROW[edge]),
      el(doc, 'span', 'vm-edge-name', sideways ? rowLetter(index) : columnNumber(index)),
    );
    const label = sideways
      ? t(`tictaccrazy.game.edge.${edge}`, { row: rowLetter(index) })
      : t(`tictaccrazy.game.edge.${edge}`, { column: columnNumber(index) });
    const repeated = blocked.has(entryKey(edge, index));
    node.classList.toggle('vm-blocked', repeated);
    if (picking?.mode === 'entry' && !repeated) node.classList.add('vm-pickable');
    if (picking?.chosenEntries.some((chosen) => chosen.edge === edge && chosen.index === index)) {
      node.classList.add('vm-picked');
    }
    const hinted =
      options.hint !== null &&
      'edge' in options.hint &&
      options.hint.edge === edge &&
      options.hint.index === index;
    node.classList.toggle('vm-hint', hinted);
    node.setAttribute(
      'aria-label',
      [
        label,
        repeated && canMove ? `(${t('tictaccrazy.game.edge.blocked')})` : '',
        hinted ? `(${t('tictaccrazy.game.hinted')})` : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
    if (repeated && canMove) node.title = t('tictaccrazy.game.edge.blocked');
    node.addEventListener('pointerenter', () => {
      select({ edge, index });
    });
    // The cursor leaving the entry it selected drops the selection, so no preview stays behind a pointer that left.
    node.addEventListener('pointerleave', () => {
      if (selection?.edge !== edge || selection.index !== index) return;
      selection = null;
      paintSelection();
    });
    entries.set(entryKey(edge, index), node);
    return node;
  }

  const winning = new Set(state.winner?.cells ?? []);
  const move = asPush(state.lastMove);
  const drawing = move !== null && options.animate;
  // A mark that slid over empty cells moves alone, from the edge to where it landed; otherwise the whole line moves.
  const traveller = drawing && !move.shifted ? move.landedAt : -1;
  const slidingCells =
    drawing && move.shifted
      ? new Set(lineCells(move, size))
      : new Set<number>(traveller >= 0 ? [traveller] : []);
  const travel = move && traveller >= 0 ? travelledCells(move, size) : 1;
  /** The cell where the new mark ended: it pops in. */
  const landed = drawing ? move.landedAt : -1;

  function cell(at: number, row: number, col: number): HTMLElement {
    const mark = state.board[at] ?? null;
    const classes = ['vm-cell'];
    if (mark) classes.push(`vm-mark-${mark}`);
    if (winning.has(at)) classes.push('vm-win');
    if (slidingCells.has(at)) classes.push(`vm-slide-${move?.edge ?? 'left'}`);
    if (at === landed) classes.push('vm-new');
    const node = el(doc, 'div', classes.join(' '), mark ?? '');
    if (at === traveller && travel > 1) node.style.setProperty('--vm-travel', String(travel));
    node.dataset.cell = String(at);
    node.setAttribute(
      'aria-label',
      t('tictaccrazy.game.cell', {
        row: rowLetter(row),
        column: columnNumber(col),
        mark: mark ?? t('tictaccrazy.game.empty'),
      }),
    );
    if (picking?.mode === 'cell' && picking.pickableCells.includes(at)) {
      node.classList.add('vm-pickable');
      node.tabIndex = 0;
      node.setAttribute('role', 'button');
      node.addEventListener('click', () => {
        picking.onPick({ cell: at });
      });
      node.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        picking.onPick({ cell: at });
      });
    }
    if (picking?.chosenCells.includes(at)) node.classList.add('vm-picked');
    cells.push(node);
    return node;
  }

  const node = el(doc, 'div', 'vm-board vm-board-push');
  node.style.setProperty('--size', String(size + 2));
  node.style.setProperty('--n', String(size));
  node.setAttribute('role', 'group');
  if (canMove && mySide) node.classList.add(`vm-board-mine-${mySide}`);
  const corner = () => el(doc, 'span');
  const columns = Array.from({ length: size }, (_, col) => col);
  node.append(corner(), ...columns.map((col) => entry('top', col)), corner());
  for (let row = 0; row < size; row += 1) {
    node.append(
      entry('left', row),
      ...columns.map((col) => cell(row * size + col, row, col)),
      entry('right', row),
    );
  }
  node.append(corner(), ...columns.map((col) => entry('bottom', col)), corner());
  paintSelection();

  return {
    node,
    selection: () => selection,
    setPreview(on) {
      preview = on;
      paintSelection();
    },
    handleKey(event) {
      if (!canMove || event.ctrlKey || event.metaKey || event.altKey) return false;
      if (event.key === 'Enter' || event.key === ' ') {
        if (!selection) return false;
        event.preventDefault();
        if (isBlocked(selection)) return true;
        options.onPush(selection.edge, selection.index);
        return true;
      }
      if (!ARROW_KEYS.includes(event.key)) return false;
      event.preventDefault();
      select(moveSelection(selection, event.key as NavigationKey, size));
      return true;
    },
  };
}
