// The Powers game panel: the power each team holds (public) and, for the player of the turn whose team still has it, the
// button that starts aiming it. While aiming, a prompt says what to tap and a button cancels (GDD decisions 55 to 57).
import type { GamePublicState, Power, Team } from '../../contracts.js';
import { el } from '../dom.js';
import type { PowerPick, Translate } from '../types.js';
import { button } from './button.js';

export const POWERS_CSS = `
.vm-powers { display: flex; flex-direction: column; align-items: center; gap: .5rem; margin: .5rem 0; }
.vm-power-teams { display: flex; flex-wrap: wrap; justify-content: center; gap: .5rem; }
.vm-power-chip { margin: 0; padding: .25rem .75rem; border: 2px solid var(--vm-border); border-radius: 999px;
  background: var(--vm-raised); font-size: .95rem; }
.vm-power-chip[data-used='true'] { opacity: .5; text-decoration: line-through; }
.vm-power-prompt { margin: 0; font-weight: 600; }
`;

export interface PowersPanelOptions {
  state: GamePublicState;
  /** The side of this player, or `null` for someone who watches. */
  mySide: Team | null;
  /** Whether this player may start aiming the power of their team now. */
  usable: boolean;
  /** The power being aimed, with the targets picked so far; `null` when not aiming. */
  pick: PowerPick | null;
  t: Translate;
  onStart: (power: Power) => void;
  onCancel: () => void;
}

/** How many targets each power takes, to tell the player how many are left. */
export const TARGETS: Record<Power, number> = { remove: 1, swap: 2, double: 2 };

export function createPowersPanel(doc: Document, options: PowersPanelOptions): HTMLElement {
  const { state, mySide, usable, pick, t } = options;
  const panel = el(doc, 'div', 'vm-powers');
  const teams = el(doc, 'div', 'vm-power-teams');
  for (const team of ['X', 'O'] as const) {
    const held = state.powers?.[team];
    if (!held) continue;
    const chip = el(
      doc,
      'p',
      'vm-power-chip',
      t('tictaccrazy.power.chip', {
        team,
        power: t(`tictaccrazy.power.${held.power}`),
        status: t(held.used ? 'tictaccrazy.power.used' : 'tictaccrazy.power.ready'),
      }),
    );
    chip.dataset.team = team;
    chip.dataset.used = String(held.used);
    teams.append(chip);
  }
  panel.append(teams);
  const mine = mySide ? state.powers?.[mySide] : undefined;
  if (pick && mine) {
    const picked = pick.power === 'double' ? pick.entries.length : pick.cells.length;
    panel.append(
      el(
        doc,
        'p',
        'vm-power-prompt',
        t(`tictaccrazy.power.prompt.${pick.power}`, { left: TARGETS[pick.power] - picked }),
      ),
      button(doc, { label: t('tictaccrazy.power.cancel'), onClick: options.onCancel }),
    );
  } else if (usable && mine) {
    const start = button(doc, {
      label: t('tictaccrazy.power.use', { power: t(`tictaccrazy.power.${mine.power}`) }),
      variant: 'primary',
      onClick: () => {
        options.onStart(mine.power);
      },
    });
    start.dataset.power = mine.power;
    panel.append(el(doc, 'p', 'vm-muted', t(`tictaccrazy.power.${mine.power}.description`)), start);
  }
  return panel;
}
