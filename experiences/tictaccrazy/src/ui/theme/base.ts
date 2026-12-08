// Page-level styles shared by every screen: the root frame (with the identity stripe in the colour of my side) and
// the text blocks.
export const BASE_CSS = `
.vm-root { --me: var(--vm-border); position: absolute; inset: 0; display: flex; flex-direction: column;
  align-items: center; gap: 2rem; padding: 2rem 1rem; overflow: auto; background: var(--vm-bg);
  color: var(--vm-text); font-family: system-ui, sans-serif; border-top: 6px solid var(--me); }
.vm-me-X { --me: var(--vm-stripe-x); }
.vm-me-O { --me: var(--vm-stripe-o); }
.vm-muted { color: var(--vm-text-muted); margin: 0; }
.vm-headline { font-size: 1.5rem; font-weight: 700; margin: 0; text-align: center; }
.vm-notice { color: var(--vm-highlight); margin: 0; text-align: center; font-weight: 600; }
`;
