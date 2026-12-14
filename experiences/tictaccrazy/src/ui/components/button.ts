// The one button of the game. Every clickable control is made here, so hover, press, focus and disabled states
// (and later any new variant) change in a single place.
import { el } from '../dom.js';

export interface ButtonOptions {
  label: string;
  /** `primary` is the filled call to action, `go` the green one that starts something; `edge` is the compact board entry. */
  variant?: 'primary' | 'go' | 'edge';
  disabled?: boolean;
  onClick?: () => void;
}

export const BUTTON_CSS = `
.vm-btn { border: 2px solid var(--vm-border); border-radius: .875rem; background: var(--vm-raised);
  color: var(--vm-text); font-weight: 700; cursor: pointer; padding: .625rem 1.125rem; font-size: 1rem;
  touch-action: manipulation; box-shadow: 0 .25rem 0 var(--vm-edge);
  transition: background-color .15s, border-color .15s, transform .1s, box-shadow .1s; }
.vm-btn:hover:not(:disabled) { background: var(--vm-hover); border-color: var(--vm-border-strong);
  transform: translateY(-1px); box-shadow: 0 .3125rem 0 var(--vm-edge); }
.vm-btn:active:not(:disabled) { background: var(--vm-press); transform: translateY(.25rem); box-shadow: 0 0 0 var(--vm-edge); }
.vm-btn:focus-visible { outline: 3px solid var(--vm-highlight); outline-offset: 2px; }
.vm-btn:disabled { opacity: .4; cursor: default; box-shadow: none; }
.vm-btn-primary { background: var(--vm-primary); color: var(--vm-on-primary); border-color: var(--vm-primary); }
.vm-btn-primary:hover:not(:disabled) { background: var(--vm-primary); border-color: var(--vm-primary);
  filter: brightness(1.15); }
.vm-btn-primary:active:not(:disabled) { background: var(--vm-primary); filter: brightness(.9); }
.vm-btn-go { background: var(--vm-success); color: var(--vm-on-success); border-color: var(--vm-success);
  box-shadow: 0 .3125rem 0 var(--vm-success-edge); font-size: 1.375rem; padding: .75rem 2rem; border-radius: 1rem; }
.vm-btn-go:hover:not(:disabled) { background: var(--vm-success); border-color: var(--vm-success); filter: brightness(1.1);
  box-shadow: 0 .375rem 0 var(--vm-success-edge); }
.vm-btn-go:active:not(:disabled) { background: var(--vm-success); box-shadow: 0 0 0 var(--vm-success-edge); }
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
