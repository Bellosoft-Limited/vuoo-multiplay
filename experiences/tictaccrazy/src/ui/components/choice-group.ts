// A setting of the lobby: a label, mutually exclusive options and a sentence that explains the picked one. The one
// who may choose sees a segmented control with the pick pressed; everyone else sees the pick as text. Reusable for
// any lobby setting.
import { el } from '../dom.js';
import { button } from './button.js';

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
`;

export interface ChoiceOption<T extends string | number> {
  value: T;
  label: string;
  /** One short sentence about what this option does, shown while it is the pick. */
  description?: string;
}

export interface ChoiceGroupOptions<T extends string | number> {
  label: string;
  options: readonly ChoiceOption<T>[];
  selected: T;
  /** Whether this player may change the pick. */
  editable: boolean;
  onPick: (value: T) => void;
}

export function createChoiceGroup<T extends string | number>(
  doc: Document,
  config: ChoiceGroupOptions<T>,
): HTMLElement {
  const block = el(doc, 'div', 'vm-choice');
  block.append(el(doc, 'p', 'vm-choice-label', config.label));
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
    block.append(el(doc, 'p', 'vm-choice-value', picked?.label ?? ''));
  }
  const description = config.options.find(
    (option) => option.value === config.selected,
  )?.description;
  if (description) block.append(el(doc, 'p', 'vm-choice-description', description));
  return block;
}
