// A titled card that groups related content (the teams, the settings). Layout only: no behaviour.
import { el } from '../dom.js';

export const PANEL_CSS = `
.vm-panel { display: grid; gap: 1.25rem; align-content: start; padding: 1.5rem; border-radius: 1.25rem;
  background: var(--vm-surface); box-shadow: 0 0 0 2px var(--vm-border); }
.vm-panel-title { margin: 0; font-size: .85rem; font-weight: 700; letter-spacing: .08em;
  text-transform: uppercase; color: var(--vm-text-muted); }
`;

export function createPanel(
  doc: Document,
  title: string,
  children: readonly HTMLElement[],
): HTMLElement {
  const panel = el(doc, 'section', 'vm-panel');
  const heading = el(doc, 'h2', 'vm-panel-title', title);
  panel.setAttribute('aria-label', title);
  panel.append(heading, ...children);
  return panel;
}
