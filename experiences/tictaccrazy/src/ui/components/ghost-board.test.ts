import { describe, expect, it } from 'vitest';

import { BOARD_CSS } from './board.js';
import { GHOST_BOARD_CSS } from './ghost-board.js';

describe('ghost board styles', () => {
  it('keeps the letter of a mark hidden, since the mark is drawn from the cell colour', () => {
    // Ghost cells are `.vm-cell` too. The board hides the letter with `font-size: 0`; the cell button rule comes later
    // with the same specificity, so it must not bring the size back.
    expect(BOARD_CSS).toMatch(/\.vm-cell \{[^}]*font-size: 0;/);
    const rule = /\.vm-cell-button \{([^}]*)\}/.exec(GHOST_BOARD_CSS)?.[1] ?? '';
    expect(rule).toContain('font-size: 0;');
    expect(rule).not.toMatch(/font-size: [1-9]/);
  });
});
