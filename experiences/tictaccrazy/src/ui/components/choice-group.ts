// A setting of the lobby: a label, mutually exclusive options and a sentence that explains the picked one. The one
// who may choose sees a segmented control with the pick pressed; everyone else sees the pick as text. Reusable for
// any lobby setting.
import { el } from '../dom.js';
import { button } from './button.js';
import { icon, type IconName } from './icons.js';

export const CHOICE_GROUP_CSS = `
.vm-choice { display: grid; gap: .625rem; justify-items: start; text-align: left; }
.vm-choice-label { margin: 0; font-weight: 600; }
.vm-choice-options { display: inline-flex; flex-wrap: wrap; gap: .25rem; padding: .25rem; border-radius: .875rem;
  background: var(--vm-cell); box-shadow: inset 0 0 0 2px var(--vm-border); }
.vm-choice-options .vm-btn { border-color: transparent; background: transparent; padding: .375rem .875rem; }
.vm-choice-options .vm-btn:hover:not(:disabled) { transform: none; box-shadow: none; background: var(--vm-hover); }
.vm-choice-options .vm-btn[aria-pressed='true'] { background: var(--vm-primary); color: var(--vm-on-primary);
  border-color: var(--vm-primary); }
.vm-choice-value { margin: 0; font-weight: 700; }
.vm-choice-description { margin: 0; color: var(--vm-text-muted); font-size: .95rem; }
.vm-cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(9.5rem, 1fr)); gap: .75rem; width: 100%; }
.vm-card { position: relative; display: grid; gap: .375rem; align-content: start; padding: 1rem; border-radius: 1rem;
  background: var(--vm-cell); box-shadow: inset 0 0 0 2px var(--vm-border); }
.vm-card .vm-icon { box-sizing: border-box; width: 100%; height: 6rem; padding: .75rem; border-radius: .875rem;
  background: var(--vm-surface); color: var(--vm-text-muted); stroke-width: 1.6; }
.vm-card .vm-btn { position: static; padding: 0; border: 0; background: none; box-shadow: none; text-align: left;
  font-size: 1.05rem; transform: none; }
.vm-card .vm-btn::after { content: ''; position: absolute; inset: 0; border-radius: 1rem; }
.vm-card .vm-btn:hover:not(:disabled), .vm-card .vm-btn:active:not(:disabled) { background: none; box-shadow: none; transform: none; }
.vm-card .vm-btn:focus-visible { outline: none; }
.vm-card:has(.vm-btn:focus-visible) { outline: 3px solid var(--vm-highlight); outline-offset: 2px; }
.vm-card:has([aria-pressed='true'])::after { content: '✓'; position: absolute; top: .625rem; right: .625rem; display: grid;
  place-items: center; width: 1.5rem; height: 1.5rem; border-radius: 50%; background: var(--vm-gold); color: var(--vm-on-gold);
  font-size: .85rem; font-weight: 900; box-shadow: 0 .125rem 0 var(--vm-gold-edge); }
.vm-card p { margin: 0; color: var(--vm-text-muted); font-size: .9rem; }
.vm-card:has([aria-pressed='true']) { background: var(--vm-highlight-soft); box-shadow: inset 0 0 0 3px var(--vm-highlight); }
.vm-card:has([aria-pressed='true']) .vm-icon { color: var(--vm-highlight); }
.vm-choice-options.vm-tiles { display: flex; width: 100%; flex-wrap: nowrap; gap: .5rem; padding: 0; background: none; box-shadow: none; }
.vm-tiles .vm-btn { display: grid; justify-items: center; align-content: start; gap: .125rem; flex: 1 1 0; min-width: 0; min-height: 5.5rem; padding: .875rem .5rem; gap: .375rem; font-size: 1.05rem; text-align: center;
  background: var(--vm-cell); border-color: transparent; }
.vm-tiles .vm-btn .vm-icon { width: 2rem; height: 2rem; color: var(--vm-text-muted); }
.vm-tiles .vm-btn[data-sub]::after { content: attr(data-sub); font-size: .7rem; font-weight: 600; color: var(--vm-text-muted); }
.vm-tiles .vm-btn[aria-pressed='true'] { background: var(--vm-primary); color: var(--vm-on-primary); border-color: var(--vm-primary); }
.vm-tiles .vm-btn[aria-pressed='true'] .vm-icon, .vm-tiles .vm-btn[aria-pressed='true']::after { color: var(--vm-on-primary); }
.vm-choice-pills .vm-choice-options { padding: 0; background: none; box-shadow: none; gap: .25rem; }
.vm-choice-pills .vm-btn { padding: .125rem .5rem; font-size: .75rem; border-radius: 999px; box-shadow: none; }
.vm-choice-pills .vm-btn[aria-pressed='true'] { background: var(--vm-gold); border-color: var(--vm-gold); color: var(--vm-on-gold); }
.vm-choice-options.vm-chips { display: flex; flex-wrap: wrap; gap: .5rem; padding: 0; background: none; box-shadow: none; }
.vm-chips .vm-btn { display: inline-flex; align-items: center; gap: .5rem; padding: .5rem 1rem; background: var(--vm-surface); border-color: transparent; }
.vm-chips .vm-btn .vm-icon { color: var(--vm-text-muted); }
.vm-chips .vm-btn[aria-pressed='true'] { background: var(--vm-primary); color: var(--vm-on-primary); }
.vm-chips .vm-btn[aria-pressed='true'] .vm-icon { color: var(--vm-on-primary); }
.vm-choice-pills .vm-choice-label { display: none; }
.vm-choice-pills .vm-choice-value { padding: .0625rem .5rem; border-radius: 999px; background: var(--vm-press); color: var(--vm-text-muted);
  font-size: .7rem; font-weight: 800; text-transform: uppercase; }
`;

export interface ChoiceOption<T extends string | number> {
  value: T;
  label: string;
  /** One short sentence about what this option does, shown while it is the pick. */
  description?: string;
  /** A short phrase for the card; the full `description` then shows under the cards for the pick. */
  summary?: string;
  /** A drawing shown with the label (the `cards` and `tiles` layouts). */
  icon?: IconName;
  /** A small line under the label, drawn by CSS so the button keeps its exact label. */
  sub?: string;
}

export interface ChoiceGroupOptions<T extends string | number> {
  label: string;
  options: readonly ChoiceOption<T>[];
  selected: T;
  /** Whether this player may change the pick. */
  editable: boolean;
  /** `segmented` (default) is one pill of options; `cards` are big options that each carry their description; `tiles` are icon blocks; `pills` are small. */
  layout?: 'segmented' | 'cards' | 'tiles' | 'pills' | 'chips';
  onPick: (value: T) => void;
}

export function createChoiceGroup<T extends string | number>(
  doc: Document,
  config: ChoiceGroupOptions<T>,
): HTMLElement {
  const layout = config.layout ?? 'segmented';
  const block = el(doc, 'div', `vm-choice${layout === 'pills' ? ' vm-choice-pills' : ''}`);
  block.append(el(doc, 'p', 'vm-choice-label', config.label));
  const choose = (option: ChoiceOption<T>) => {
    const choice = button(doc, {
      label: option.label,
      onClick: () => {
        config.onPick(option.value);
      },
    });
    choice.setAttribute('aria-pressed', String(option.value === config.selected));
    if ((layout === 'tiles' || layout === 'chips') && option.icon)
      choice.prepend(icon(doc, option.icon));
    if (option.sub) choice.dataset.sub = option.sub;
    return choice;
  };
  if (config.editable && layout === 'cards') {
    const grid = el(doc, 'div', 'vm-cards');
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', config.label);
    for (const option of config.options) {
      const card = el(doc, 'div', 'vm-card');
      if (option.icon) card.append(icon(doc, option.icon));
      card.append(choose(option));
      const brief = option.summary ?? option.description;
      if (brief) card.append(el(doc, 'p', '', brief));
      grid.append(card);
    }
    block.append(grid);
    const detail = config.options.find((option) => option.value === config.selected);
    if (detail?.summary && detail.description) {
      block.append(el(doc, 'p', 'vm-choice-description', detail.description));
    }
    return block;
  }
  if (config.editable) {
    const group = el(
      doc,
      'div',
      `vm-choice-options${layout === 'tiles' ? ' vm-tiles' : layout === 'chips' ? ' vm-chips' : ''}`,
    );
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', config.label);
    group.append(...config.options.map(choose));
    block.append(group);
  } else {
    const picked = config.options.find((option) => option.value === config.selected);
    block.append(el(doc, 'p', 'vm-choice-value', picked?.label ?? ''));
  }
  const description = config.options.find(
    (option) => option.value === config.selected,
  )?.description;
  if (description) block.append(el(doc, 'p', 'vm-choice-description', description));
  return block;
}
