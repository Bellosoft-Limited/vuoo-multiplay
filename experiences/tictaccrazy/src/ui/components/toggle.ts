// An on/off switch with a label (`role="switch"`), for per-player choices. It owns its state: the caller gets
// `onChange` and can read `checked` back.
import { el } from '../dom.js';
import { icon, type IconName } from './icons.js';

export const TOGGLE_CSS = `
.vm-toggle { display: inline-flex; align-items: center; gap: .75rem; padding: .25rem .5rem; border: 0;
  background: none; color: var(--vm-text-muted); font: inherit; font-size: .95rem; cursor: pointer;
  touch-action: manipulation; }
.vm-toggle-track { position: relative; width: 2.5rem; height: 1.5rem; border-radius: 999px;
  background: var(--vm-press); box-shadow: inset 0 0 0 2px var(--vm-border);
  transition: background-color .15s, box-shadow .15s; }
.vm-toggle-thumb { position: absolute; top: .25rem; left: .25rem; width: 1rem; height: 1rem; border-radius: 50%;
  background: var(--vm-text-muted); transition: transform .15s, background-color .15s; }
.vm-toggle[aria-checked='true'] .vm-toggle-track { background: var(--vm-primary);
  box-shadow: inset 0 0 0 2px var(--vm-primary); }
.vm-toggle[aria-checked='true'] .vm-toggle-thumb { transform: translateX(1rem); background: var(--vm-on-primary); }
.vm-toggle:hover .vm-toggle-track { box-shadow: inset 0 0 0 2px var(--vm-border-strong); }
.vm-toggle:active .vm-toggle-thumb { transform: scale(.9); }
.vm-toggle[aria-checked='true']:active .vm-toggle-thumb { transform: translateX(1rem) scale(.9); }
.vm-toggle:focus-visible { outline: 3px solid var(--vm-highlight); outline-offset: 2px; border-radius: .5rem; }
.vm-toggle-chip { gap: .5rem; padding: .5rem .875rem; border-radius: .875rem; background: var(--vm-raised);
  color: var(--vm-text); font-weight: 700; box-shadow: inset 0 0 0 2px var(--vm-border); }
.vm-toggle-chip[aria-checked='true'] { color: var(--vm-success); box-shadow: inset 0 0 0 2px var(--vm-success); }
.vm-toggle-chip[aria-checked='false'] { color: var(--vm-text-muted); }
@media (prefers-reduced-motion: reduce) { .vm-toggle-track, .vm-toggle-thumb { transition: none; } }
`;

export interface ToggleOptions {
  label: string;
  /** A drawing before the label; the toggle then reads as a compact chip. */
  icon?: IconName;
  /** A short text drawn beside the icon by CSS; the full label stays in the DOM for screen readers. */
  short?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

export interface Toggle {
  node: HTMLButtonElement;
  checked(): boolean;
}

export function createToggle(doc: Document, options: ToggleOptions): Toggle {
  const node = el(doc, 'button', `vm-toggle${options.icon ? ' vm-toggle-chip' : ''}`);
  node.type = 'button';
  node.setAttribute('role', 'switch');
  let checked = options.checked;
  const track = el(doc, 'span', 'vm-toggle-track');
  track.append(el(doc, 'span', 'vm-toggle-thumb'));
  if (options.icon) {
    node.append(icon(doc, options.icon));
    node.title = options.label;
    if (options.short) node.dataset.short = options.short;
  } else node.append(track);
  node.append(el(doc, 'span', '', options.label));
  const paint = () => {
    node.setAttribute('aria-checked', String(checked));
  };
  paint();
  node.addEventListener('click', () => {
    checked = !checked;
    paint();
    options.onChange(checked);
  });
  return { node, checked: () => checked };
}
