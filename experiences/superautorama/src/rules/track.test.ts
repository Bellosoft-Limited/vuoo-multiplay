import { describe, expect, it } from 'vitest';

import {
  buildTrack,
  halfWidthFor,
  LANE_SPACING,
  poseAt,
  sampleAt,
  TRACK_LIMITS,
  type TrackIssueCode,
  type TrackPointTuple,
  type TrackSpec,
  trackViolation,
  validateTrack,
  wrapS,
} from './track.js';
import { TRACK_PRESETS } from './tracks/index.js';

/** `count` control points of the closed curve `f(t)`, t in [0, 2π), rounded like a configured track. */
function curve(count: number, f: (t: number) => [number, number]): TrackSpec {
  const points = Array.from({ length: count }, (_, k): TrackPointTuple => {
    const [x, y] = f((2 * Math.PI * k) / count);
    return [Math.round(x), Math.round(y)];
  });
  return { points };
}

const circle = (r: number, cx = 800, cy = 450, count = 16): TrackSpec =>
  curve(count, (t) => [cx + r * Math.cos(t), cy + r * Math.sin(t)]);

/** A figure eight (lemniscate of Gerono) crossing itself at (800, 450), at about 87°. */
const figureEight = curve(24, (t) => [800 + 550 * Math.cos(t), 450 + 270 * Math.sin(2 * t)]);

const codes = (spec: TrackSpec, lanes: number): TrackIssueCode[] =>
  validateTrack(spec, lanes).map((issue) => issue.code);

describe('buildTrack', () => {
  it('measures a circle-ish track close to 2πr', () => {
    const track = buildTrack(circle(300), 5);
    expect(track.length).toBeGreaterThan(2 * Math.PI * 300 * 0.99);
    expect(track.length).toBeLessThan(2 * Math.PI * 300 * 1.01);
    expect(track.halfWidth).toBe(halfWidthFor(5));
    expect(track.crossings).toEqual([]);
  });

  it('samples every SAMPLE_STEP or so, starting at the first point', () => {
    const track = buildTrack(circle(300), 5);
    expect(track.samples[0]).toMatchObject({ s: 0, x: 1100, y: 450 });
    const step = track.samples[1]?.s ?? 0;
    expect(step).toBeGreaterThan(3.5);
    expect(step).toBeLessThan(4.5);
  });

  it('gives a circle a curvature of about 1/r, positive when turning towards the normal', () => {
    // Points in increasing angle turn towards (nx, ny) = (-sin h, cos h): with y down, that is clockwise on screen.
    const track = buildTrack(circle(300), 5);
    for (const s of [0, 500, 1000, 1500]) {
      const at = sampleAt(track, s);
      expect(at.curvature).toBeCloseTo(1 / 300, 3);
      // The normal points at the centre of this circle.
      expect(at.x + at.nx * 300).toBeCloseTo(800, -1);
      expect(at.y + at.ny * 300).toBeCloseTo(450, -1);
    }
  });

  it('detects where a figure eight crosses itself, with the later pass on top', () => {
    const track = buildTrack(figureEight, 5);
    expect(track.crossings).toHaveLength(1);
    const [crossing] = track.crossings;
    if (!crossing) throw new Error('no crossing');
    expect(crossing.x).toBeCloseTo(800, 0);
    expect(crossing.y).toBeCloseTo(450, 0);
    expect(crossing.sOver).toBeGreaterThan(crossing.sUnder);
    expect(crossing.angle).toBeGreaterThan((80 * Math.PI) / 180);
    for (const s of [crossing.sUnder, crossing.sOver]) {
      const at = sampleAt(track, s);
      expect(Math.hypot(at.x - crossing.x, at.y - crossing.y)).toBeLessThan(1);
    }
    expect(crossing.flat).toBe(false);
  });

  it('marks the crossings the spec names as flat', () => {
    expect(buildTrack({ ...figureEight, flat: [0] }, 5).crossings[0]?.flat).toBe(true);
  });
});

describe('validateTrack: flat crossings', () => {
  it('accepts a flat crossing the track has', () => {
    expect(validateTrack({ ...figureEight, flat: [0] }, 5)).toEqual([]);
  });

  it('refuses a flat crossing the track does not have', () => {
    const issues = validateTrack({ ...figureEight, flat: [1] }, 5);
    expect(issues.map((issue) => issue.code)).toEqual(['FLAT_MISSING']);
    expect(issues[0]?.params).toEqual({ count: 1, index: 2 });
    expect(codes({ ...circle(300), flat: [0] }, 5)).toEqual(['FLAT_MISSING']);
  });
});

describe('wrapS and sampleAt', () => {
  it('maps any distance onto one lap', () => {
    expect(wrapS(250, 100)).toBe(50);
    expect(wrapS(-10, 100)).toBe(90);
    expect(wrapS(0, 100)).toBe(0);
  });

  it('reads the same point one lap later or earlier', () => {
    const track = buildTrack(circle(300), 5);
    const here = sampleAt(track, 123);
    for (const s of [123 + track.length, 123 - track.length, 123 + 3 * track.length]) {
      const there = sampleAt(track, s);
      expect(there.x).toBeCloseTo(here.x, 6);
      expect(there.y).toBeCloseTo(here.y, 6);
    }
  });
});

describe('poseAt', () => {
  it('offsets each lane along the left normal, centred on the centre line', () => {
    const track = buildTrack(circle(300), 5);
    const s = 700;
    const centre = sampleAt(track, s);
    const offsets = [0, 1, 2, 3, 4].map((lane) => {
      const pose = poseAt(track, s, lane);
      expect(pose.heading).toBeCloseTo(centre.heading, 9);
      return (pose.x - centre.x) * centre.nx + (pose.y - centre.y) * centre.ny;
    });
    expect(offsets.map((o) => Math.round(o))).toEqual([
      -2 * LANE_SPACING,
      -LANE_SPACING,
      0,
      LANE_SPACING,
      2 * LANE_SPACING,
    ]);
  });

  it('puts a single lane on the centre line', () => {
    const track = buildTrack(circle(300), 1);
    const pose = poseAt(track, 300, 0);
    const centre = sampleAt(track, 300);
    expect(pose.x).toBeCloseTo(centre.x, 9);
    expect(pose.y).toBeCloseTo(centre.y, 9);
  });
});

describe('validateTrack', () => {
  it('accepts a wide circle at every lane count', () => {
    for (const lanes of [1, 2, 3, 4, 5]) expect(validateTrack(circle(300), lanes)).toEqual([]);
  });

  it('accepts a figure eight with a straight, steep crossover away from the start', () => {
    expect(validateTrack(figureEight, 5)).toEqual([]);
  });

  it('refuses fewer than 4 or more than 64 points', () => {
    expect(
      codes(
        {
          points: [
            [100, 100],
            [200, 200],
            [300, 100],
          ],
        },
        1,
      ),
    ).toEqual(['POINT_COUNT']);
    expect(codes(circle(300, 800, 450, 65), 1)).toEqual(['POINT_COUNT']);
  });

  it('refuses a track whose asphalt leaves the space, saying where', () => {
    const issues = validateTrack(circle(300, 800, 350), 5);
    expect(issues.map((issue) => issue.code)).toEqual(['OUT_OF_BOUNDS']);
    expect(issues[0]?.message).toMatch(/near \(\d+, \d+\)/);
    // The same place and numbers, for an interface to phrase in its own language.
    const [x, y] =
      /near \((\d+), (\d+)\)/
        .exec(issues[0]?.message ?? '')
        ?.slice(1)
        .map(Number) ?? [];
    expect(issues[0]?.places).toEqual([{ x, y }]);
    expect(issues[0]?.params).toEqual({
      margin: Math.round(halfWidthFor(5) + TRACK_LIMITS.boundsMargin),
    });
    // The same circle fits one lane, which needs less room.
    expect(validateTrack(circle(300, 800, 350), 1)).toEqual([]);
  });

  it('refuses a bend tighter than half the track width plus a margin', () => {
    const teardrop = curve(16, (t) => {
      const r = t === 0 ? 420 : 250;
      return [800 + r * Math.cos(t), 450 + r * Math.sin(t)];
    });
    const issues = validateTrack(teardrop, 5);
    expect(issues.map((issue) => issue.code)).toContain('TOO_TIGHT');
    expect(issues.find((issue) => issue.code === 'TOO_TIGHT')?.message).toContain(
      `at least ${halfWidthFor(5) + TRACK_LIMITS.radiusMargin} px`,
    );
  });

  it('refuses two parts of the track that run too close without crossing', () => {
    // A peanut whose waist brings the top and bottom passes 100 px apart.
    const peanut = curve(32, (t) => [
      800 + 500 * Math.cos(t),
      450 + (250 + 200 * Math.cos(2 * t)) * Math.sin(t),
    ]);
    expect(codes(peanut, 5)).toEqual(['OVERLAP']);
    // Both parts are marked.
    expect(validateTrack(peanut, 5)[0]?.places).toHaveLength(2);
    // One lane is narrow enough for that gap.
    expect(validateTrack(peanut, 1)).toEqual([]);
  });

  it('refuses a crossover at a shallow angle', () => {
    const flat = curve(24, (t) => [800 + 600 * Math.cos(t), 450 + 70 * Math.sin(2 * t)]);
    const issues = validateTrack(flat, 1);
    expect(issues.map((issue) => issue.code)).toEqual(['CROSSING_ANGLE']);
    expect(issues[0]?.message).toContain('26°');
    expect(issues[0]?.params).toEqual({ angle: 26, min: 30 });
  });

  it('refuses a crossover on a curve', () => {
    // A limacon: its inner loop crosses the outer one where both are still turning.
    const limacon = curve(32, (t) => {
      const r = 130 * (1 + 2 * Math.cos(t));
      return [650 + r * Math.cos(t), 450 + r * Math.sin(t)];
    });
    expect(codes(limacon, 1)).toEqual(['CROSSING_IN_CURVE']);
  });

  it('refuses a crossover next to the start/finish line', () => {
    // The figure eight, started right on its crossing.
    const atCrossing = curve(24, (t) => [
      800 + 550 * Math.cos(t + Math.PI / 2),
      450 + 270 * Math.sin(2 * (t + Math.PI / 2)),
    ]);
    expect(codes(atCrossing, 5)).toEqual(['CROSSING_NEAR_START']);
  });

  it('refuses more than two crossovers', () => {
    const chain = curve(48, (t) => [800 + 650 * Math.cos(t), 450 + 90 * Math.sin(4 * t)]);
    expect(buildTrack(chain, 1).crossings).toHaveLength(3);
    expect(codes(chain, 1)).toEqual(['TOO_MANY_CROSSINGS']);
  });

  it('refuses a track whose points run too far around the loop', () => {
    const issues = validateTrack(circle(300, 800, 450, 64), 1);
    expect(issues).toEqual([]);
    const zigzag: TrackSpec = {
      points: Array.from({ length: 64 }, (_, i): TrackPointTuple => (i % 2 ? [1600, 900] : [0, 0])),
    };
    expect(codes(zigzag, 1)).toEqual(['TOO_LONG']);
  });

  it('refuses a lap shorter than the minimum', () => {
    const small = circle(200, 800, 450, 12);
    expect(codes(small, 1)).toEqual(['TOO_SHORT']);
    expect(validateTrack(small, 1)[0]?.message).toContain(`${TRACK_LIMITS.minLength} px`);
  });

  it('refuses points on top of each other without failing', () => {
    expect(
      codes(
        {
          points: [
            [5, 5],
            [5, 5],
            [5, 5],
            [5, 5],
          ],
        },
        1,
      ),
    ).toEqual(['TOO_SHORT']);
  });

  it('gives every issue whole-number params and places', () => {
    const specs: [TrackSpec, number][] = [
      [{ points: [[100, 100]] }, 1],
      [circle(300, 800, 350), 5],
      [curve(16, (t) => [800 + (t === 0 ? 420 : 250) * Math.cos(t), 450 + 250 * Math.sin(t)]), 5],
      [
        curve(32, (t) => [
          800 + 500 * Math.cos(t),
          450 + (250 + 200 * Math.cos(2 * t)) * Math.sin(t),
        ]),
        5,
      ],
      [curve(24, (t) => [800 + 600 * Math.cos(t), 450 + 70 * Math.sin(2 * t)]), 1],
      [curve(48, (t) => [800 + 650 * Math.cos(t), 450 + 90 * Math.sin(4 * t)]), 1],
      [circle(200, 800, 450, 12), 1],
    ];
    const seen = new Set<TrackIssueCode>();
    for (const [spec, lanes] of specs) {
      for (const issue of validateTrack(spec, lanes)) {
        seen.add(issue.code);
        for (const value of Object.values(issue.params)) expect(Number.isInteger(value)).toBe(true);
        for (const { x, y } of issue.places) {
          expect(Number.isInteger(x) && Number.isInteger(y), issue.code).toBe(true);
        }
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(6);
  });

  it('reports at most one issue per code', () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const tangle: TrackSpec = {
      points: Array.from({ length: 64 }, (): TrackPointTuple => [
        Math.round(random() * 1600),
        Math.round(random() * 900),
      ]),
    };
    const found = codes(tangle, 5);
    expect(found.length).toBeGreaterThan(0);
    expect(new Set(found).size).toBe(found.length);
  });

  describe('stays fast on crafted tracks (it runs before any rate limit)', () => {
    const spec = (f: (i: number) => [number, number]): TrackSpec => ({
      points: Array.from({ length: 64 }, (_, i): TrackPointTuple => f(i)),
    });
    const corners: [number, number][] = [
      [0, 0],
      [1600, 900],
      [0, 900],
      [1600, 0],
    ];
    const crafted: [string, TrackSpec, TrackIssueCode][] = [
      ['corner to corner', spec((i) => (i % 2 ? [1600, 900] : [0, 0])), 'TOO_LONG'],
      ['top to bottom', spec((i) => [800, i % 2 ? 900 : 0]), 'TOO_LONG'],
      ['four-corner star', spec((i) => corners[i % 4] ?? [0, 0]), 'TOO_LONG'],
      // Just under the length cap: back and forth along one line, then a 64-spike star.
      ['short back and forth', spec((i) => (i % 2 ? [905, 509] : [695, 391])), 'TOO_TIGHT'],
      [
        'small star',
        spec((i) => {
          const a = (i * 2 * Math.PI * 29) / 64;
          return [Math.round(800 + 124 * Math.cos(a)), Math.round(450 + 124 * Math.sin(a))];
        }),
        'TOO_TIGHT',
      ],
    ];

    it.each(crafted)('refuses %s quickly', (_, track, code) => {
      validateTrack(track, 5); // Warm up, so the budget measures the algorithm rather than the JIT.
      for (const lanes of [1, 5]) {
        const start = performance.now();
        const found = codes(track, lanes);
        // Measured at about 3 ms or less; the budget leaves a wide margin for slow CI machines.
        expect(performance.now() - start).toBeLessThan(50);
        expect(found).toContain(code);
      }
    });
  });
});

describe('trackViolation', () => {
  /** Tracks that pass and tracks that fail each rule. */
  const fixtures: TrackSpec[] = [
    circle(300),
    figureEight,
    circle(300, 800, 350),
    circle(200, 800, 450, 12),
    curve(16, (t) => {
      const r = t === 0 ? 420 : 250;
      return [800 + r * Math.cos(t), 450 + r * Math.sin(t)];
    }),
    curve(32, (t) => [800 + 500 * Math.cos(t), 450 + (250 + 200 * Math.cos(2 * t)) * Math.sin(t)]),
    curve(24, (t) => [800 + 600 * Math.cos(t), 450 + 70 * Math.sin(2 * t)]),
    curve(32, (t) => {
      const r = 130 * (1 + 2 * Math.cos(t));
      return [650 + r * Math.cos(t), 450 + r * Math.sin(t)];
    }),
    curve(24, (t) => [
      800 + 550 * Math.cos(t + Math.PI / 2),
      450 + 270 * Math.sin(2 * (t + Math.PI / 2)),
    ]),
    curve(48, (t) => [800 + 650 * Math.cos(t), 450 + 90 * Math.sin(4 * t)]),
    {
      points: Array.from({ length: 64 }, (_, i): TrackPointTuple => (i % 2 ? [1600, 900] : [0, 0])),
    },
  ];

  it('is 0 exactly when validateTrack passes', () => {
    // The presets with points pulled about (a fixed pseudo-random walk), so both sides of every rule turn up.
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const pulled = Object.values(TRACK_PRESETS).flatMap((preset) =>
      Array.from({ length: 12 }, (): TrackSpec => ({
        points: preset.points.map(([x, y]): TrackPointTuple => {
          if (next() > 0.2) return [x, y];
          return [
            Math.round(Math.min(1600, Math.max(0, x + (next() - 0.5) * 140))),
            Math.round(Math.min(900, Math.max(0, y + (next() - 0.5) * 140))),
          ];
        }),
      })),
    );
    let valid = 0;
    let invalid = 0;
    for (const spec of [...fixtures, ...pulled]) {
      for (const lanes of [1, 3, 5]) {
        const passes = validateTrack(spec, lanes).length === 0;
        expect(trackViolation(spec, lanes) === 0, JSON.stringify(spec.points)).toBe(passes);
        if (passes) valid++;
        else invalid++;
      }
    }
    expect(valid).toBeGreaterThan(20);
    expect(invalid).toBeGreaterThan(20);
  });

  it('counts every bad spot, so mending one of several is progress', () => {
    // Clicked into the corners of the space: every corner is out of bounds. Pulling the corners in one by one does
    // not change the issue (still out of bounds, same numbers) but always lowers the violation.
    const corners: TrackPointTuple[] = [
      [60, 40],
      [1540, 40],
      [1540, 860],
      [60, 860],
    ];
    const inward: TrackPointTuple[] = [
      [300, 200],
      [1300, 200],
      [1300, 700],
      [300, 700],
    ];
    const steps = [0, 1, 2, 3].map((pulled): TrackSpec => ({
      points: corners.map((p, i) => (i < pulled ? (inward[i] ?? p) : p)),
    }));
    for (const spec of steps) expect(codes(spec, 5)).toEqual(['OUT_OF_BOUNDS']);
    const violations = steps.map((spec) => trackViolation(spec, 5));
    violations.slice(1).forEach((violation, i) => {
      expect(violation).toBeLessThan(violations[i] ?? 0);
    });
  });

  it('cannot measure a track with too few points or one far too long', () => {
    expect(
      trackViolation(
        {
          points: [
            [0, 0],
            [100, 0],
            [100, 100],
          ],
        },
        5,
      ),
    ).toBeGreaterThanOrEqual(1e9);
    expect(trackViolation(fixtures.at(-1) ?? circle(300), 1)).toBeGreaterThanOrEqual(1e9);
  });
});
