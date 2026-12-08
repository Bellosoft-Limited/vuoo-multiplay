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
    expect(issues).toMatchObject([
      { code: 'TARGET_UNKNOWN', message: 'Target 2 names no hole (6).' },
      { code: 'TARGET_REPEATED', message: 'Target 3 repeats hole 1.' },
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
    expect(issues).toMatchObject([
      { code: 'UNREACHABLE', message: 'Hole 5 is above the highest bar (1140).' },
    ]);
  });

  it('refuses a hole reaching into the bottom band, where a new ball appears', () => {
    const band = PANEL_LIMITS.bottomBand;
    const issues = validatePanel({
      ...example,
      holes: [[250, band + 29], ...example.holes.slice(1)],
    });
    expect(issues).toEqual([
      {
        code: 'IN_BOTTOM_BAND',
        message: `Hole 0 reaches into the bottom band (${String(band)}).`,
        places: [{ x: 250, y: band + 29 }],
      },
    ]);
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
      {
        code: 'OVERLAP',
        message: `Hole 0 and hole 1 are ${String(gap - 1)} apart, less than ${String(gap)}.`,
      },
    ]);
    const apart = { ...close, holes: [close.holes[0] ?? [0, 0], [300 + 60 + gap, 500] as const] };
    expect(validatePanel(apart)).toEqual([]);
  });

  it('refuses more obstacles than the limits', () => {
    const bombs = Array.from({ length: 21 }, (): [number, number] => [500, 900]);
    expect(codes({ ...example, bombs })).toEqual(['OBSTACLE_COUNT']);
  });

  describe('obstacles', () => {
    const L = PANEL_LIMITS;

    it('accepts bombs, barriers and moving holes clear of everything', () => {
      expect(
        validatePanel({
          ...example,
          bombs: [[800, 1000]],
          barriers: [[350, 760, 900]],
          movers: [[1100, 200, 700]],
        }),
      ).toEqual([]);
    });

    it('checks bombs as holes: inside the panel, above the band, apart from every hole', () => {
      expect(codes({ ...example, bombs: [[10, 800]] })).toEqual(['OUT_OF_BOUNDS']);
      expect(codes({ ...example, bombs: [[800, 250]] })).toEqual(['IN_BOTTOM_BAND']);
      expect(validatePanel({ ...example, bombs: [[250, 420]] })).toMatchObject([
        {
          code: 'OVERLAP',
          places: [
            { x: 250, y: 380 },
            { x: 250, y: 420 },
          ],
        },
      ]);
    });

    it('refuses a barrier too short, too long, near a side or in the band', () => {
      const barrier = (x: number, bottom: number, top: number) =>
        codes({ ...example, barriers: [[x, bottom, top]] });
      expect(barrier(350, 760, 760 + L.minBarrierLength - 1)).toEqual(['BARRIER_LENGTH']);
      expect(barrier(350, 600, 600 + L.maxBarrierLength + 1)).toContain('BARRIER_LENGTH');
      expect(barrier(L.barrierMargin - 1, 760, 900)).toEqual(['OUT_OF_BOUNDS']);
      expect(barrier(350, L.bottomBand - 1, 320)).toContain('IN_BOTTOM_BAND');
    });

    it('keeps room for the ball between a barrier and a hole, and between two barriers', () => {
      // Hole 2 is at (480, 560), radius 30: a barrier must stay 80 from its centre.
      expect(
        codes({ ...example, barriers: [[480 + 30 + L.barrierClearance - 1, 500, 600]] }),
      ).toEqual(['OVERLAP']);
      expect(codes({ ...example, barriers: [[480 + 30 + L.barrierClearance, 500, 600]] })).toEqual(
        [],
      );
      expect(
        codes({
          ...example,
          barriers: [
            [350, 760, 900],
            [350 + L.barrierGap - 1, 760, 900],
          ],
        }),
      ).toContain('OVERLAP');
    });

    it('refuses a moving hole with a short track, or whose track passes over a hole or a barrier', () => {
      expect(codes({ ...example, movers: [[1100, 300, 300 + L.minMoverTravel - 1]] })).toEqual([
        'MOVER_TRAVEL',
      ]);
      expect(codes({ ...example, movers: [[900, 200, 700]] })).toEqual(['OVERLAP']);
      expect(
        codes({ ...example, barriers: [[350, 1000, 1140]], movers: [[1100, 200, 700]] }),
      ).toEqual(['OVERLAP']);
    });
  });
});
