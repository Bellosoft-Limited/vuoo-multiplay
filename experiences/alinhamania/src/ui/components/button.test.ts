// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import { button } from './button.js';

describe('button', () => {
  it('is a plain button with the label and no variant by default', () => {
    const node = button(document, { label: 'Go' });
    expect(node.type).toBe('button');
    expect(node.textContent).toBe('Go');
    expect(node.className).toBe('vm-btn');
    expect(node.disabled).toBe(false);
  });

  it('adds the variant class and the disabled state', () => {
    const node = button(document, { label: 'Go', variant: 'primary', disabled: true });
    expect(node.classList.contains('vm-btn-primary')).toBe(true);
    expect(node.disabled).toBe(true);
  });

  it('calls onClick', () => {
    const onClick = vi.fn();
    button(document, { label: 'Go', onClick }).click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
