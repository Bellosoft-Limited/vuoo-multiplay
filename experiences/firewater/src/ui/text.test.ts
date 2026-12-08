import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import { catalogs } from '../catalogs.js';
import { clockText, levelTitle } from './text.js';

describe('shared texts', () => {
  const t = createTestTranslator('en-GB', catalogs);

  it('writes times as minutes and two-digit seconds, down for level times and up for the running clock', () => {
    expect(clockText(t, 'en-GB', 65_999, 'down')).toBe('1:05');
    expect(clockText(t, 'en-GB', 9_000, 'down')).toBe('0:09');
    expect(clockText(t, 'en-GB', 65_001, 'up')).toBe('1:06');
    expect(clockText(t, 'en-GB', 200, 'up')).toBe('0:01');
    expect(clockText(t, 'en-GB', 0, 'up')).toBe('0:00');
    expect(clockText(t, 'en-GB', -500, 'down')).toBe('0:00');
  });

  it('titles a level with its number and catalog name', () => {
    expect(levelTitle(t, 1)).toBe('Level 2: Hold On');
    expect(levelTitle(t, 7)).toBe('Level 8');
    const pt = createTestTranslator('pt-BR', catalogs);
    expect(levelTitle(pt, 0)).toContain(catalogs['pt-BR']['firewater.level.name.firstSteps']);
  });
});
