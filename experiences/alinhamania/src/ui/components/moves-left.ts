// The moves each team still has in a match with a limit, each number in its team's colour.
import type { GamePublicState } from '../../contracts.js';
import { el } from '../dom.js';
import type { Translate } from '../types.js';

export const MOVES_LEFT_CSS = `
.vm-moves { display: flex; align-items: center; gap: .75rem; margin: 0; padding: .25rem 1rem;
  border-radius: 999px; background: var(--vm-raised); box-shadow: 0 0 0 2px var(--vm-border);
  font-weight: 700; font-variant-numeric: tabular-nums; }
.vm-moves-X { color: var(--vm-x); }
.vm-moves-O { color: var(--vm-o); }
`;

export function createMovesLeft(
  doc: Document,
  movesLeft: NonNullable<GamePublicState['movesLeft']>,
  t: Translate,
): HTMLElement {
  const node = el(doc, 'p', 'vm-moves');
  node.setAttribute(
    'aria-label',
    t('alinhamania.game.movesLeft', { x: movesLeft.X, o: movesLeft.O }),
  );
  node.append(
    el(doc, 'span', '', t('alinhamania.game.movesLeft.label')),
    el(doc, 'span', 'vm-moves-X', `X ${String(movesLeft.X)}`),
    el(doc, 'span', 'vm-moves-O', `O ${String(movesLeft.O)}`),
  );
  return node;
}
