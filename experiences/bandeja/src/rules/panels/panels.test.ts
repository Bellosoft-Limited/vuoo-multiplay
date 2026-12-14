import { describe, expect, it } from 'vitest';

import { PANEL_PRESET_NAMES, type PanelPresetName } from '../../contracts.js';
import { hasObstacles, validatePanel, withoutObstacles } from '../panel.js';

import { PANEL_PRESETS, resolvePanelSpec, stagesOf } from './index.js';
import { panelFromRows } from './rows.js';

describe('panel presets', () => {
  it.each(PANEL_PRESET_NAMES)('%s is valid with and without its obstacles', (name) => {
    expect(validatePanel(PANEL_PRESETS[name])).toEqual([]);
    expect(validatePanel(withoutObstacles(PANEL_PRESETS[name]))).toEqual([]);
  });

  it.each(PANEL_PRESET_NAMES)('%s has targets that rise, and obstacles', (name) => {
    const { holes, targets } = PANEL_PRESETS[name];
    const heights = targets.map((index) => holes[index]?.[1] ?? Number.NaN);
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
    expect(new Set(heights).size).toBe(heights.length);
    expect(hasObstacles(PANEL_PRESETS[name])).toBe(true);
  });

  it('go from the fewest targets and holes to the most (GDD §6)', () => {
    const size = (name: PanelPresetName) => {
      const { holes, holeRadius, targets, bombs, barriers, movers } = PANEL_PRESETS[name];
      return [
        holes.length,
        holeRadius,
        targets.length,
        bombs?.length ?? 0,
        barriers?.length ?? 0,
        movers?.length ?? 0,
      ];
    };
    expect(PANEL_PRESET_NAMES.map(size)).toEqual([
      [9, 36, 4, 1, 1, 0],
      [13, 34, 5, 2, 1, 1],
      [18, 32, 7, 2, 2, 1],
      [29, 30, 9, 3, 2, 1],
      [34, 28, 11, 4, 2, 2],
      [50, 26, 13, 5, 3, 1],
    ]);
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

  it('keeps the obstacles', () => {
    const obstacles = {
      bombs: [[500, 600]] as const,
      barriers: [[300, 400, 600]] as const,
      movers: [[900, 200, 800]] as const,
    };
    expect(panelFromRows(30, [{ y: 300, xs: [100], target: 100 }], obstacles)).toMatchObject(
      obstacles,
    );
  });
});

describe('resolvePanelSpec', () => {
  it('gives the preset, or the custom panel with custom', () => {
    expect(resolvePanelSpec({ panelPreset: 'maze' })).toBe(PANEL_PRESETS.maze);
    const panel = { holeRadius: 30, holes: [[500, 600] as const], targets: [0] };
    expect(resolvePanelSpec({ panelPreset: 'custom', panel })).toBe(panel);
    expect(() => resolvePanelSpec({ panelPreset: 'custom' })).toThrow();
  });
});

describe('stagesOf', () => {
  it('gives the six presets and starts on the room preset', () => {
    const { stages, start } = stagesOf({ panelPreset: 'climb' });
    expect(stages.map((stage) => stage.name)).toEqual([...PANEL_PRESET_NAMES]);
    expect(start).toBe(3);
    expect(stages[4]?.panel).toBe(PANEL_PRESETS.maze);
    expect(stages[4]?.plain).toEqual(withoutObstacles(PANEL_PRESETS.maze));
  });

  it('adds the custom panel last, and starts on it, in a custom room', () => {
    const panel = { name: 'Mine', holeRadius: 30, holes: [[500, 600] as const], targets: [0] };
    const { stages, start } = stagesOf({ panelPreset: 'custom', panel });
    expect(stages.map((stage) => stage.name)).toEqual([...PANEL_PRESET_NAMES, 'custom']);
    expect(start).toBe(PANEL_PRESET_NAMES.length);
    expect(stages.at(-1)?.panel).toBe(panel);
  });
});
