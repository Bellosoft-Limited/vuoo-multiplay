// A labelled group of mutually exclusive options (single match / best of 3, board size...). The one who may choose
// sees buttons with the pick pressed; everyone else sees the pick as text. Reusable for any lobby setting.
import { el } from '../dom.js';
import { button } from './button.js';

export const CHOICE_GROUP_CSS = `
.vm-choice { display: grid; gap: .5rem; justify-items: center; text-align: center; }
.vm-choice-options { display: flex; flex-wrap: wrap; justify-content: center; gap: .5rem; }
.vm-btn[aria-pressed='true'] { background: var(--vm-primary); color: var(--vm-on-primary);
  border-color: var(--vm-primary); }
`;

export interface ChoiceGroupOptions<T extends string | number> {
  label: string;
  options: readonly { value: T; label: string }[];
  selected: T;
  /** Whether this player may change the pick. */
  editable: boolean;
  /** A short line under the group, e.g. what the pick means. */
  hint?: string;
  onPick: (value: T) => void;
}

export function createChoiceGroup<T extends string | number>(
  doc: Document,
  config: ChoiceGroupOptions<T>,
): HTMLElement {
  const block = el(doc, 'div', 'vm-choice');
  block.append(el(doc, 'p', 'vm-muted', config.label));
  if (config.editable) {
    const group = el(doc, 'div', 'vm-choice-options');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', config.label);
    group.append(
      ...config.options.map((option) => {
        const choice = button(doc, {
          label: option.label,
          onClick: () => {
            config.onPick(option.value);
          },
        });
        choice.setAttribute('aria-pressed', String(option.value === config.selected));
        return choice;
      }),
    );
    block.append(group);
  } else {
    const picked = config.options.find((option) => option.value === config.selected);
    block.append(el(doc, 'p', '', picked?.label ?? ''));
  }
  if (config.hint) block.append(el(doc, 'p', 'vm-muted', config.hint));
  return block;
}
