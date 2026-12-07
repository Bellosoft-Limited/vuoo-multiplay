// Plain-DOM helpers shared by the screens (ADR-0009: no React, no HTML strings).

export function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const BASE_CSS = `
.bdj-root { position: absolute; inset: 0; display: flex; flex-direction: column; gap: 1rem; padding: 1rem;
  overflow: auto; background: #0f172a; color: #f8fafc; font-family: system-ui, sans-serif; }
.bdj-muted { color: #94a3b8; margin: 0; }
.bdj-total { font-size: 2.5rem; font-weight: 700; margin: 0; }
`;
