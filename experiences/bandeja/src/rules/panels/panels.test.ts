import { describe, expect, it } from 'vitest';

import { PANEL_PRESET_NAMES } from '../../contracts.js';
import { validatePanel } from '../panel.js';

import { PANEL_PRESETS, resolvePanelSpec } from './index.js';
import { panelFromRows } from './rows.js';

describe('panel presets', () => {
  it.each(PANEL_PRESET_NAMES)('%s is valid', (name) => {
    expect(validatePanel(PANEL_PRESETS[name])).toEqual([]);
  });

  it.each(PANEL_PRESET_NAMES)('%s has targets that rise', (name) => {
    const { holes, targets } = PANEL_PRESETS[name];
    const heights = targets.map((index) => holes[index]?.[1] ?? Number.NaN);
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
    expect(new Set(heights).size).toBe(heights.length);
  });

  it('match the sizes of GDD §6', () => {
    const size = (name: (typeof PANEL_PRESET_NAMES)[number]) => {
      const { holes, holeRadius, targets } = PANEL_PRESETS[name];
      return { holes: holes.length, holeRadius, targets: targets.length };
    };
    expect(size('easy')).toEqual({ holes: 12, holeRadius: 34, targets: 5 });
    expect(size('classic')).toEqual({ holes: 24, holeRadius: 30, targets: 8 });
    expect(size('hard')).toEqual({ holes: 36, holeRadius: 28, targets: 10 });
  });
});

describe('panelFromRows', () => {
  it('numbers holes in row order and lists targets in the order of their rows', () => {
    expect(
      panelFromRows(30, [
        { y: 300, xs: [100, 400], target: 400 },
        { y: 500, xs: [200] },
        { y: 700, xs: [150, 600], target: 150 },
      ]),
    ).toEqual({
      holeRadius: 30,
      holes: [
        [100, 300],
        [400, 300],
        [200, 500],
        [150, 700],
        [600, 700],
      ],
      targets: [1, 3],
    });
  });
});

describe('resolvePanelSpec', () => {
  it('gives the preset, or the custom panel with custom', () => {
    expect(resolvePanelSpec({ panelPreset: 'hard' })).toBe(PANEL_PRESETS.hard);
    const panel = { holeRadius: 30, holes: [[500, 600] as const], targets: [0] };
    expect(resolvePanelSpec({ panelPreset: 'custom', panel })).toBe(panel);
    expect(() => resolvePanelSpec({ panelPreset: 'custom' })).toThrow();
  });
});
