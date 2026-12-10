// The Arena panel: who waits for the table (the next to play first) and the ranking of the room, most wins first.
import type { GamePublicState } from '../../contracts.js';
import { el } from '../dom.js';
import type { Translate } from '../types.js';

export const ARENA_CSS = `
.vm-arena { display: grid; gap: .5rem; justify-items: center; text-align: center; margin: 0; }
.vm-arena h4 { margin: 0; font-size: 1rem; }
.vm-arena ol { margin: 0; padding: 0; list-style: none; display: grid; gap: .25rem; }
.vm-arena-wins { font-variant-numeric: tabular-nums; font-weight: 700; }
`;

/** `null` when there is nothing to show: not in the Arena, or nobody waits and nobody won yet. */
export function createArenaPanel(
  doc: Document,
  state: GamePublicState,
  t: Translate,
): HTMLElement | null {
  const { arena } = state;
  if (!arena || (arena.queue.length === 0 && arena.ranking.length === 0)) return null;
  const nameOf = (seat: number) => state.players[seat]?.nickname ?? '';
  const node = el(doc, 'section', 'vm-arena');
  if (arena.queue.length > 0) {
    node.append(
      el(
        doc,
        'p',
        'vm-muted vm-arena-queue',
        t('tictaccrazy.arena.queue', { names: arena.queue.map(nameOf).join(', ') }),
      ),
    );
  }
  if (arena.ranking.length > 0) {
    const list = el(doc, 'ol', 'vm-arena-ranking');
    for (const { seat, wins } of arena.ranking) {
      const row = el(doc, 'li', 'vm-arena-row');
      row.append(
        el(doc, 'span', '', nameOf(seat)),
        el(doc, 'span', 'vm-arena-wins', ` ${t('tictaccrazy.arena.wins', { count: wins })}`),
      );
      list.append(row);
    }
    node.append(el(doc, 'h4', '', t('tictaccrazy.arena.ranking')), list);
  }
  return node;
}
