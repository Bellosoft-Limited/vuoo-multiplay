// A number with a minus and a plus button: for a setting that goes up and down in fixed steps. The caller owns the
// value; every press asks `onChange` for the next one and the screen redraws with the new state. Reusable.
import { el } from '../dom.js';
import { button } from './button.js';

export const STEPPER_CSS = `
.vm-stepper { display: inline-flex; align-items: center; gap: .5rem; }
.vm-stepper-value { min-width: 4.5rem; text-align: center; font-weight: 700; font-variant-numeric: tabular-nums; }
`;

export interface StepperOptions {
  value: number;
  min: number;
  max: number;
  step: number;
  /** Text shown for the value (e.g. "10 moves"). */
  format: (value: number) => string;
  decreaseLabel: string;
  increaseLabel: string;
  onChange: (value: number) => void;
}

export function createStepper(doc: Document, options: StepperOptions): HTMLElement {
  const { value, min, max, step } = options;
  const node = el(doc, 'div', 'vm-stepper');
  node.setAttribute('role', 'group');
  const minus = button(doc, {
    label: '−',
    disabled: value - step < min,
    onClick: () => {
      options.onChange(value - step);
    },
  });
  minus.setAttribute('aria-label', options.decreaseLabel);
  const plus = button(doc, {
    label: '+',
    disabled: value + step > max,
    onClick: () => {
      options.onChange(value + step);
    },
  });
  plus.setAttribute('aria-label', options.increaseLabel);
  node.append(minus, el(doc, 'span', 'vm-stepper-value', options.format(value)), plus);
  return node;
}
