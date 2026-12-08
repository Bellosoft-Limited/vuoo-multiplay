// The one button of the game. Every clickable control is made here, so hover, press, focus and disabled states
// (and later any new variant) change in a single place.
import { el } from '../dom.js';

export interface ButtonOptions {
  label: string;
  /** `primary` is the filled call to action; `edge` is the compact board entry. */
  variant?: 'primary' | 'edge';
  disabled?: boolean;
  onClick?: () => void;
}

export const BUTTON_CSS = `
.vm-btn { border: 2px solid var(--vm-border); border-radius: .75rem; background: var(--vm-raised);
  color: var(--vm-text); font-weight: 600; cursor: pointer; padding: .5rem 1rem; font-size: 1rem;
  touch-action: manipulation;
  transition: background-color .15s, border-color .15s, transform .1s, box-shadow .15s; }
.vm-btn:hover:not(:disabled) { background: var(--vm-hover); border-color: var(--vm-border-strong);
  transform: translateY(-1px); box-shadow: 0 .25rem .75rem var(--vm-shadow); }
.vm-btn:active:not(:disabled) { background: var(--vm-press); transform: translateY(1px) scale(.97);
  box-shadow: none; }
.vm-btn:focus-visible { outline: 3px solid var(--vm-highlight); outline-offset: 2px; }
.vm-btn:disabled { opacity: .4; cursor: default; }
.vm-btn-primary { background: var(--vm-primary); color: var(--vm-on-primary); border-color: var(--vm-primary); }
.vm-btn-primary:hover:not(:disabled) { background: var(--vm-primary); border-color: var(--vm-primary);
  filter: brightness(1.15); }
.vm-btn-primary:active:not(:disabled) { background: var(--vm-primary); filter: brightness(.9); }
.vm-btn-edge { padding: 0; font-size: 1.25rem; min-height: 2.5rem; }
@media (prefers-reduced-motion: reduce) {
  .vm-btn, .vm-btn:hover:not(:disabled), .vm-btn:active:not(:disabled) { transition: none; transform: none; }
}
`;

export function button(doc: Document, options: ButtonOptions): HTMLButtonElement {
  const node = el(
    doc,
    'button',
    `vm-btn${options.variant ? ` vm-btn-${options.variant}` : ''}`,
    options.label,
  );
  node.type = 'button';
  node.disabled = options.disabled ?? false;
  const { onClick } = options;
  if (onClick) node.addEventListener('click', onClick);
  return node;
}
