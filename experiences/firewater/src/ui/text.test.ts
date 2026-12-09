import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import { catalogs, type FirewaterKey } from '../catalogs.js';
import type { ClearWire } from '../contracts.js';
import { BUILT_IN_LEVELS } from '../rules/levels/index.js';
import { testLevel } from '../rules/test-support.js';
import { clockText, finishedTitle, levelTitle } from './text.js';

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

  it('labels each built-in start level, and its Play level option, as the big screen titles it', () => {
    for (const locale of ['en-GB', 'pt-BR'] as const) {
      const translate = createTestTranslator(locale, catalogs);
      BUILT_IN_LEVELS.forEach((_, index) => {
        expect(
          translate(`firewater.config.startLevel.option.${String(index + 1)}` as FirewaterKey),
        ).toBe(levelTitle(translate, BUILT_IN_LEVELS, index));
      });
    }
  });

  it('titles a built-in level with its number and catalog name', () => {
    expect(levelTitle(t, BUILT_IN_LEVELS, 1)).toBe('Level 2: Hold On');
    expect(levelTitle(t, BUILT_IN_LEVELS, 9)).toBe('Level 10: Grand Finale');
    expect(levelTitle(t, BUILT_IN_LEVELS, 12)).toBe('Level 13');
    const pt = createTestTranslator('pt-BR', catalogs);
    expect(levelTitle(pt, BUILT_IN_LEVELS, 0)).toContain(
      catalogs['pt-BR']['firewater.level.name.firstSteps'],
    );
  });

  it("titles a custom level with the creator's name for it, as it is, in every locale", () => {
    // A custom level whose id is a built-in one's still shows its own name.
    const levels = [
      { ...testLevel(), id: 'hold-on', name: 'Ponte de lava' },
      { ...testLevel(), id: 'custom-2', name: 'The Climb' },
    ];
    expect(levelTitle(t, levels, 0)).toBe('Level 1: Ponte de lava');
    expect(levelTitle(t, levels, 1)).toBe('Level 2: The Climb');
    expect(levelTitle(t, levels, 2)).toBe('Level 3');
    const pt = createTestTranslator('pt-BR', catalogs);
    expect(levelTitle(pt, levels, 1)).toContain('The Climb');
  });

  it("says every level was cleared only once each of the room's levels has a clear", () => {
    const clear = (levelIndex: number): ClearWire => ({ levelIndex, timeMs: 1000 });
    const two = [
      { ...testLevel(), name: 'One' },
      { ...testLevel(), name: 'Two' },
    ];
    expect(finishedTitle(t, two, [clear(1)])).toBe('You cleared the last level!');
    expect(finishedTitle(t, two, [clear(0), clear(1)])).toBe('You cleared every level!');
    expect(finishedTitle(t, BUILT_IN_LEVELS, [clear(0), clear(1)])).toBe(
      'You cleared the last level!',
    );
  });
});
