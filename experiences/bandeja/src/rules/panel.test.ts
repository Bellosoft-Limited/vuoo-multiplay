import { describe, expect, it } from 'vitest';

import { PANEL_LIMITS, validatePanel, type PanelSpec } from './panel.js';

/** The GDD §6 example: valid. */
const example: PanelSpec = {
  holeRadius: 30,
  holes: [
    [250, 380],
    [700, 420],
    [480, 560],
    [180, 700],
    [820, 760],
    [500, 900],
  ],
  targets: [1, 3, 5],
};

const codes = (panel: PanelSpec) => validatePanel(panel).map((issue) => issue.code);

describe('validatePanel', () => {
  it('accepts the GDD example', () => {
    expect(validatePanel(example)).toEqual([]);
  });

  it('accepts targets in any order', () => {
    expect(validatePanel({ ...example, targets: [5, 0, 2] })).toEqual([]);
  });

  it('refuses a hole count, radius or target count out of range, and checks nothing else then', () => {
    expect(codes({ ...example, holes: [] })).toEqual(['HOLE_COUNT']);
    const many = Array.from({ length: 61 }, (_, i): [number, number] => [100, 300 + i]);
    expect(codes({ ...example, holes: many })).toEqual(['HOLE_COUNT']);
    expect(codes({ ...example, holeRadius: PANEL_LIMITS.minHoleRadius - 1 })).toEqual([
      'HOLE_RADIUS',
    ]);
    expect(codes({ ...example, holeRadius: PANEL_LIMITS.maxHoleRadius + 1 })).toEqual([
      'HOLE_RADIUS',
    ]);
    expect(codes({ ...example, targets: [] })).toEqual(['TARGET_COUNT']);
  });

  it('refuses a target that names no hole, or repeats one', () => {
    const issues = validatePanel({ ...example, targets: [1, 6, 1] });
    expect(issues.map((issue) => [issue.code, issue.params])).toEqual([
      ['TARGET_UNKNOWN', { position: 2, index: 6 }],
      ['TARGET_REPEATED', { position: 3, index: 1 }],
    ]);
  });

  it('refuses a hole not entirely inside the panel', () => {
    const at = (x: number, y: number): PanelSpec => ({
      ...example,
      holes: [...example.holes.slice(0, 5), [x, y]],
    });
    expect(codes(at(29, 900))).toEqual(['OUT_OF_BOUNDS']);
    expect(codes(at(971, 900))).toEqual(['OUT_OF_BOUNDS']);
    expect(codes(at(30, 900))).toEqual([]);
    expect(codes(at(970, 900))).toEqual([]);
  });

  it('refuses a hole above the highest bar', () => {
    const issues = validatePanel({
      ...example,
      holes: [...example.holes.slice(0, 5), [500, 1141]],
    });
    expect(issues).toMatchObject([{ code: 'UNREACHABLE', holes: [5] }]);
  });

  it('refuses a hole reaching into the bottom band, where a new ball appears', () => {
    const band = PANEL_LIMITS.bottomBand;
    const issues = validatePanel({
      ...example,
      holes: [[250, band + 29], ...example.holes.slice(1)],
    });
    expect(issues).toMatchObject([{ code: 'IN_BOTTOM_BAND', holes: [0], params: { band } }]);
    expect(
      validatePanel({ ...example, holes: [[250, band + 30], ...example.holes.slice(1)] }),
    ).toEqual([]);
  });

  it('refuses holes whose edges are less than the gap apart, naming both', () => {
    const gap = PANEL_LIMITS.holeGap;
    const close: PanelSpec = {
      holeRadius: 30,
      holes: [
        [300, 500],
        [300 + 60 + gap - 1, 500],
      ],
      targets: [0],
    };
    expect(validatePanel(close)).toMatchObject([
      { code: 'OVERLAP', holes: [0, 1], params: { gap: gap - 1, min: gap } },
    ]);
    const apart = { ...close, holes: [close.holes[0] ?? [0, 0], [300 + 60 + gap, 500] as const] };
    expect(validatePanel(apart)).toEqual([]);
  });
});
