// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';

import { createChoiceGroup } from './choice-group.js';

const options = [
  { value: 3, label: 'Three' },
  { value: 4, label: 'Four' },
] as const;

describe('choice group', () => {
  it('shows buttons with the pick pressed to who may choose, and reports the pick', () => {
    const onPick = vi.fn();
    const node = createChoiceGroup(document, {
      label: 'Size',
      options,
      selected: 4,
      editable: true,
      hint: 'A hint',
      onPick,
    });
    const buttons = [...node.querySelectorAll('button')];
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    expect(node.textContent).toContain('A hint');
    buttons[0]?.click();
    expect(onPick).toHaveBeenCalledWith(3);
  });

  it('shows only the pick as text to everyone else', () => {
    const node = createChoiceGroup(document, {
      label: 'Size',
      options,
      selected: 3,
      editable: false,
      onPick: vi.fn(),
    });
    expect(node.querySelector('button')).toBeNull();
    expect(node.textContent).toContain('Three');
    expect(node.textContent).not.toContain('Four');
  });
});
