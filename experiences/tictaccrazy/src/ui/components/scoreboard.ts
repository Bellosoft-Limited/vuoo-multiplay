// The score of a best-of-3: X on the left, O on the right, each number in its team's colour.
import type { GamePublicState } from '../../contracts.js';
import { el } from '../dom.js';
import type { Translate } from '../types.js';

export const SCOREBOARD_CSS = `
.vm-score { display: flex; flex: none; align-items: center; gap: .75rem; white-space: nowrap; margin: 0; padding: .25rem 1.25rem;
  border-radius: 999px; background: var(--vm-raised); box-shadow: 0 0 0 2px var(--vm-border);
  font-size: 1.25rem; font-weight: 700; font-variant-numeric: tabular-nums; }
.vm-score-X { color: var(--vm-x); }
.vm-score-O { color: var(--vm-o); }
`;

export function createScoreboard(
  doc: Document,
  series: NonNullable<GamePublicState['series']>,
  t: Translate,
): HTMLElement {
  const node = el(doc, 'p', 'vm-score');
  node.setAttribute(
    'aria-label',
    t('tictaccrazy.game.score', { x: series.wins.X, o: series.wins.O }),
  );
  node.append(
    el(doc, 'span', 'vm-score-X', `X ${String(series.wins.X)}`),
    el(doc, 'span', '', '×'),
    el(doc, 'span', 'vm-score-O', `${String(series.wins.O)} O`),
  );
  return node;
}
