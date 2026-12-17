// The board of the Ghost game: every cell is a button. A click (or Enter and Space on the selected cell) places the
// mark in an empty cell. The mark that will vanish with the next placement of the team of the turn is drawn
// translucent with a dashed outline; the mark that just vanished fades out. Like the push board it changes the existing
// nodes for the selection, because rebuilding the board under the cursor would lose the click.
import type { GamePublicState, Hint, Team } from '../../contracts.js';
import { moveCellSelection, type NavigationKey } from '../controller-model.js';
import { columnNumber, rowLetter } from '../coordinates.js';
import { el } from '../dom.js';
import type { Translate } from '../types.js';

const ARROW_KEYS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

export const GHOST_BOARD_CSS = `
.vm-cell-button { border: 0; padding: 0; font: inherit; font-size: 0; font-weight: 800; cursor: default;
  touch-action: manipulation; }
.vm-cell-button:not(:disabled) { cursor: pointer; }
.vm-cell-button:focus-visible { outline: 3px solid var(--vm-highlight); outline-offset: 2px; }
.vm-cell-button:disabled { color: inherit; }
.vm-cell-button.vm-mark-X:disabled { color: var(--vm-x); }
.vm-cell-button.vm-mark-O:disabled { color: var(--vm-o); }
.vm-cell-button.vm-preview-X:disabled { color: color-mix(in srgb, var(--vm-x) 45%, transparent); }
.vm-cell-button.vm-preview-O:disabled { color: color-mix(in srgb, var(--vm-o) 45%, transparent); }
.vm-cell-button.vm-hint { outline: 3px dashed var(--vm-highlight); outline-offset: -3px; background: var(--vm-highlight-soft); }
.vm-vanishing { opacity: .45; outline: 3px dashed var(--vm-text-muted); outline-offset: -3px; }
@keyframes vm-vanish { from { opacity: .45; transform: scale(1); } to { opacity: 0; transform: scale(.6); } }
.vm-vanished { animation: vm-vanish .45s ease-in forwards; pointer-events: none; }
@media (prefers-reduced-motion: reduce) { .vm-vanished { animation: none; opacity: 0; } }
`;

export interface GhostBoardOptions {
  state: GamePublicState;
  /** Whether this screen may place now (my turn). */
  canMove: boolean;
  /** The side of this player, drawn as the faded mark on the selected cell. */
  mySide: Team | null;
  /** Animate the last move: false on the first render and when the move was already drawn. */
  animate: boolean;
  /** The cell selected before a redraw, so the selection survives a new state. */
  selection: number | null;
  /** Whether the faded mark on the selected cell is drawn. */
  preview: boolean;
  t: Translate;
  onPlace: (cell: number) => void;
  /** The partner of the player of the turn may point at a cell without placing a mark. */
  canHint: boolean;
  /** The cell the player or their partner pointed at for this turn. */
  hint: Hint | null;
  onHint: (hint: Hint) => void;
}

export interface GhostBoard {
  node: HTMLElement;
  selection(): number | null;
  setPreview(on: boolean): void;
  handleKey(event: KeyboardEvent): boolean;
}

export function createGhostBoard(doc: Document, options: GhostBoardOptions): GhostBoard {
  const { state, canMove, mySide, t } = options;
  const { size } = state;
  let selection = canMove ? options.selection : null;
  let preview = options.preview;
  const cells: HTMLButtonElement[] = [];
  const winning = new Set(state.winner?.cells ?? []);
  const move = state.lastMove;
  const drawing = move !== null && options.animate;

  const free = (at: number) => state.board[at] === null;

  function paintSelection(): void {
    cells.forEach((cell, at) => {
      // The fading mark keeps its letter until its animation ends.
      if (cell.classList.contains('vm-vanished')) return;
      const on = canMove && selection === at && free(at);
      cell.classList.toggle('vm-selected', on);
      const next = on && preview && mySide ? mySide : null;
      for (const team of ['X', 'O'] as const) {
        cell.classList.toggle(`vm-preview-${team}`, next === team);
      }
      cell.textContent = next ?? state.board[at] ?? '';
    });
  }

  function select(next: number | null): void {
    if (!canMove) return;
    selection = next;
    paintSelection();
  }

  function cell(at: number, row: number, col: number): HTMLButtonElement {
    const mark = state.board[at] ?? null;
    const vanishing = state.vanishing === at;
    const justVanished = drawing && move.vanished === at;
    const classes = ['vm-cell', 'vm-cell-button'];
    if (mark) classes.push(`vm-mark-${mark}`);
    if (vanishing) classes.push('vm-vanishing');
    if (winning.has(at)) classes.push('vm-win');
    if (drawing && move.landedAt === at) classes.push('vm-new');
    const node = el(doc, 'button', classes.join(' '), mark ?? '');
    node.type = 'button';
    node.disabled = (!canMove && !options.canHint) || mark !== null;
    const hinted = options.hint !== null && 'cell' in options.hint && options.hint.cell === at;
    if (hinted) node.classList.add('vm-hint');
    node.dataset.cell = String(at);
    const label = t('tictaccrazy.game.cell', {
      row: rowLetter(row),
      column: columnNumber(col),
      mark: mark ?? t('tictaccrazy.game.empty'),
    });
    node.setAttribute(
      'aria-label',
      [
        label,
        vanishing ? t('tictaccrazy.game.vanishing') : '',
        hinted ? `(${t('tictaccrazy.game.hinted')})` : '',
      ]
        .filter(Boolean)
        .join(' '),
    );
    node.addEventListener('click', () => {
      if (canMove) options.onPlace(at);
      else options.onHint({ cell: at });
    });
    node.addEventListener('pointerenter', () => {
      select(at);
    });
    // The cursor leaving the cell it selected drops the selection, so no preview stays behind a pointer that left.
    node.addEventListener('pointerleave', () => {
      if (selection !== at) return;
      selection = null;
      paintSelection();
    });
    const reducedMotion = doc.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (justVanished && !reducedMotion) {
      // The mark that just vanished fades out on its empty cell, then leaves it empty.
      node.classList.add(`vm-mark-${move.team}`, 'vm-vanished');
      node.textContent = move.team;
      node.addEventListener('animationend', () => {
        node.classList.remove(`vm-mark-${move.team}`, 'vm-vanished');
        node.textContent = '';
      });
    }
    cells.push(node);
    return node;
  }

  const node = el(doc, 'div', 'vm-board vm-board-open');
  node.style.setProperty('--size', String(size));
  node.setAttribute('role', 'group');
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) node.append(cell(row * size + col, row, col));
  }
  // The names of the rows and columns, for reading aloud; the cells already carry them in their accessible names.
  const names = (kind: 'cols' | 'rows', text: (at: number) => string) => {
    const strip = el(doc, 'div', `vm-coords vm-coords-${kind}`);
    strip.setAttribute('aria-hidden', 'true');
    strip.append(...Array.from({ length: size }, (_, at) => el(doc, 'span', '', text(at))));
    return strip;
  };
  node.append(names('cols', columnNumber), names('rows', rowLetter));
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
        if (selection === null || !free(selection)) return false;
        event.preventDefault();
        options.onPlace(selection);
        return true;
      }
      if (!ARROW_KEYS.includes(event.key)) return false;
      event.preventDefault();
      select(moveCellSelection(selection, event.key as NavigationKey, size, state.board));
      return true;
    },
  };
}
