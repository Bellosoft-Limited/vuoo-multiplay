// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import { createToggle } from './toggle.js';

describe('toggle', () => {
  it('is a labelled switch that shows its state', () => {
    const toggle = createToggle(document, { label: 'Preview', checked: true, onChange: vi.fn() });
    expect(toggle.node.getAttribute('role')).toBe('switch');
    expect(toggle.node.textContent).toBe('Preview');
    expect(toggle.node.getAttribute('aria-checked')).toBe('true');
  });

  it('flips on click and reports the new value', () => {
    const onChange = vi.fn();
    const toggle = createToggle(document, { label: 'Preview', checked: true, onChange });
    toggle.node.click();
    expect(toggle.node.getAttribute('aria-checked')).toBe('false');
    expect(toggle.checked()).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith(false);
    toggle.node.click();
    expect(onChange).toHaveBeenLastCalledWith(true);
  });
});
