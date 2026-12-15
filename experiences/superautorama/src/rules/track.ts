// Track geometry (GDD §6): a closed Catmull-Rom spline through the control points, sampled once into an
// arc-length table. Pure: the server simulates on it and every screen draws from it, so all agree on the
// same track. Coordinates are virtual pixels in a 1600 × 900 space.

import { MAX_CROSSINGS, TRACK_SPACE } from '../contracts.js';

/** Distance between two lane centres, in virtual pixels. */
export const LANE_SPACING = 22;

/** Asphalt beyond the outer lanes, on each side. */
export const TRACK_BORDER = 8;

/** Arc-length step of the sample table. */
export const SAMPLE_STEP = 4;

/** Window (in arc length, each side) over which curvature is averaged, so one sample cannot spike a limit. */
export const CURVATURE_WINDOW = 24;

/** Dense samples per spline segment used to measure arc length before resampling. */
const DENSE_PER_SEGMENT = 64;

export type TrackPointTuple = readonly [x: number, y: number];

/**
 * A track as configured: the control points, in race order (the start/finish line is at the first point), and which
 * of its crossings are flat (indexes into `TrackGeometry.crossings`); every other crossing is a bridge.
 */
export interface TrackSpec {
  readonly points: readonly TrackPointTuple[];
  readonly flat?: readonly number[] | undefined;
}

export interface TrackSample {
  /** Arc length from the start line along the centre line. */
  readonly s: number;
  readonly x: number;
  readonly y: number;
  /** Direction of travel, in radians (`atan2(dy, dx)`). */
  readonly heading: number;
  /**
   * Unit normal `(-sin h, cos h)`, as in the sketch. With y pointing down (screen space) it points to the right of
   * travel. Lane offsets go along it, so lane 0 (negative offset) is on the driver's left.
   */
  readonly nx: number;
  readonly ny: number;
  /** Signed curvature (1 / radius), averaged over `CURVATURE_WINDOW`; positive turns towards the normal. */
  readonly curvature: number;
}

/**
 * A place where the track passes over itself. On a bridge the later pass (`sOver`) goes over; on a flat crossing both
 * passes meet at ground level, and two cars that meet there crash (GDD §6).
 */
export interface TrackCrossing {
  readonly x: number;
  readonly y: number;
  /** Arc length of the earlier pass, which goes under. */
  readonly sUnder: number;
  /** Arc length of the later pass, which goes over. */
  readonly sOver: number;
  /** Angle between the two passes, in radians, 0..π/2. */
  readonly angle: number;
  /** A flat crossing (from `TrackSpec.flat`) rather than a bridge. */
  readonly flat: boolean;
}

export interface TrackGeometry {
  readonly spec: TrackSpec;
  readonly lanes: number;
  /** Centre-line length: one lap. */
  readonly length: number;
  /** Half the asphalt width for `lanes` lanes, border included. */
  readonly halfWidth: number;
  /** Samples every `SAMPLE_STEP` along the centre line, starting at s = 0. */
  readonly samples: readonly TrackSample[];
  readonly crossings: readonly TrackCrossing[];
}

export interface Pose {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
}

export function halfWidthFor(lanes: number): number {
  return (lanes * LANE_SPACING) / 2 + TRACK_BORDER;
}

/** Sideways offset of a lane (0-based) from the centre line, along the sample normal. */
export function laneOffset(lanes: number, lane: number): number {
  return (lane - (lanes - 1) / 2) * LANE_SPACING;
}

/** `list[i]`, with `i` wrapped onto the list: a closed track reads its neighbours across the end. */
function ring<T>(list: ArrayLike<T>, i: number): T {
  const n = list.length;
  const item = list[((i % n) + n) % n];
  if (item === undefined) throw new Error('ring: empty list');
  return item;
}

const catmullRom = (a: number, b: number, c: number, d: number, t: number): number =>
  0.5 *
  (2 * b +
    (-a + c) * t +
    (2 * a - 5 * b + 4 * c - d) * t * t +
    (-a + 3 * b - 3 * c + d) * t * t * t);

/** The closed spline sampled densely (not uniform in arc length). */
function densePolyline(points: readonly TrackPointTuple[]): { x: number; y: number }[] {
  const n = points.length;
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring(points, i - 1);
    const b = ring(points, i);
    const c = ring(points, i + 1);
    const d = ring(points, i + 2);
    for (let k = 0; k < DENSE_PER_SEGMENT; k++) {
      const t = k / DENSE_PER_SEGMENT;
      out.push({
        x: catmullRom(a[0], b[0], c[0], d[0], t),
        y: catmullRom(a[1], b[1], c[1], d[1], t),
      });
    }
  }
  return out;
}

/** Wraps an angle difference into (-π, π]. */
export function wrapAngle(angle: number): number {
  let a = angle % (2 * Math.PI);
  if (a <= -Math.PI) a += 2 * Math.PI;
  if (a > Math.PI) a -= 2 * Math.PI;
  return a;
}

/** Positive modulo, so any distance maps onto one lap. */
export function wrapS(s: number, length: number): number {
  const r = s % length;
  return r < 0 ? r + length : r;
}

function resample(dense: { x: number; y: number }[]): { x: number; y: number }[] {
  const n = dense.length;
  const cumulative = [0];
  for (let i = 1; i <= n; i++) {
    const p = ring(dense, i - 1);
    const q = ring(dense, i);
    cumulative.push(ring(cumulative, i - 1) + Math.hypot(q.x - p.x, q.y - p.y));
  }
  const total = ring(cumulative, n);
  const count = Math.max(8, Math.round(total / SAMPLE_STEP));
  const step = total / count;
  const out: { x: number; y: number }[] = [];
  let j = 0;
  for (let k = 0; k < count; k++) {
    const s = k * step;
    while (ring(cumulative, j + 1) < s) j++;
    const span = ring(cumulative, j + 1) - ring(cumulative, j);
    const f = span > 0 ? (s - ring(cumulative, j)) / span : 0;
    const p = ring(dense, j);
    const q = ring(dense, j + 1);
    out.push({ x: p.x + (q.x - p.x) * f, y: p.y + (q.y - p.y) * f });
  }
  return out;
}

function segmentIntersection(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  p3: { x: number; y: number },
  p4: { x: number; y: number },
): { x: number; y: number; t: number; u: number } | undefined {
  const d1x = p2.x - p1.x;
  const d1y = p2.y - p1.y;
  const d2x = p4.x - p3.x;
  const d2y = p4.y - p3.y;
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-12) return undefined;
  const t = ((p3.x - p1.x) * d2y - (p3.y - p1.y) * d2x) / denom;
  const u = ((p3.x - p1.x) * d1y - (p3.y - p1.y) * d1x) / denom;
  if (t < 0 || t >= 1 || u < 0 || u >= 1) return undefined;
  return { x: p1.x + d1x * t, y: p1.y + d1y * t, t, u };
}

/**
 * A uniform grid over sample indices, so neighbour queries cost O(n) instead of O(n²) even for long tracks.
 * Each index is filed under every cell its box `[x0, x1] × [y0, y1]` touches.
 */
class SampleGrid {
  private readonly cells = new Map<number, number[]>();
  private readonly size: number;

  constructor(size: number) {
    this.size = size;
  }

  private static key(cx: number, cy: number): number {
    // Cells never go beyond a few thousand in either direction for any finite track that passes the schema.
    return (cx + 32768) * 65536 + (cy + 32768);
  }

  add(index: number, x0: number, y0: number, x1: number, y1: number): void {
    for (let cx = Math.floor(x0 / this.size); cx <= Math.floor(x1 / this.size); cx++) {
      for (let cy = Math.floor(y0 / this.size); cy <= Math.floor(y1 / this.size); cy++) {
        const key = SampleGrid.key(cx, cy);
        const cell = this.cells.get(key);
        if (cell) cell.push(index);
        else this.cells.set(key, [index]);
      }
    }
  }

  /**
   * The cells touched by the box, each a list of indexes (an index may be in more than one). Whole cells rather than
   * one index at a time: validation walks them for every sample, and a generator per index costs more than the checks.
   */
  cellsIn(x0: number, y0: number, x1: number, y1: number): number[][] {
    const found: number[][] = [];
    for (let cx = Math.floor(x0 / this.size); cx <= Math.floor(x1 / this.size); cx++) {
      for (let cy = Math.floor(y0 / this.size); cy <= Math.floor(y1 / this.size); cy++) {
        const cell = this.cells.get(SampleGrid.key(cx, cy));
        if (cell) found.push(cell);
      }
    }
    return found;
  }
}

/** Shortest distance along the lap between two arc lengths. */
function arcGap(a: number, b: number, length: number): number {
  const d = Math.abs(a - b) % length;
  return Math.min(d, length - d);
}

/**
 * Self-intersections of the centre line, ignoring neighbouring samples, in order of `sUnder`. Stops once `stopAfter`
 * crossings are found (validation only needs to know there are too many).
 */
function findCrossings(
  samples: readonly TrackSample[],
  step: number,
  stopAfter = Infinity,
): TrackCrossing[] {
  const n = samples.length;
  // A degenerate track (all points on top of each other) has no step and no crossings.
  if (!(step > 0) || stopAfter <= 0) return [];
  const minGap = Math.ceil(64 / step);
  const grid = new SampleGrid(32);
  for (let i = 0; i < n; i++) {
    const a = ring(samples, i);
    const b = ring(samples, i + 1);
    grid.add(i, Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y));
  }
  const seen = new Int32Array(n).fill(-1);
  const crossings: TrackCrossing[] = [];
  for (let i = 0; i < n; i++) {
    const a = ring(samples, i);
    const b = ring(samples, i + 1);
    const box = [
      Math.min(a.x, b.x),
      Math.min(a.y, b.y),
      Math.max(a.x, b.x),
      Math.max(a.y, b.y),
    ] as const;
    for (const cell of grid.cellsIn(...box)) {
      for (const j of cell) {
        if (j < i + minGap || n - (j - i) < minGap || seen[j] === i) continue;
        seen[j] = i;
        const c = ring(samples, j);
        const d = ring(samples, j + 1);
        const hit = segmentIntersection(a, b, c, d);
        if (!hit) continue;
        const angle = Math.abs(wrapAngle(c.heading - a.heading));
        crossings.push({
          x: hit.x,
          y: hit.y,
          sUnder: a.s + hit.t * step,
          sOver: c.s + hit.u * step,
          angle: angle > Math.PI / 2 ? Math.PI - angle : angle,
          flat: false,
        });
        if (crossings.length >= stopAfter) return crossings;
      }
    }
  }
  return crossings.sort((p, q) => p.sUnder - q.sUnder || p.sOver - q.sOver);
}

/** The crossings with the ones `flat` names marked flat. */
function markFlat(
  crossings: readonly TrackCrossing[],
  flat: readonly number[] | undefined,
): TrackCrossing[] {
  return crossings.map((crossing, index) => ({
    ...crossing,
    flat: flat?.includes(index) ?? false,
  }));
}

/** Builds the sampled geometry. Does not validate: call `validateTrack` first for configured tracks. */
export function buildTrack(spec: TrackSpec, lanes: number): TrackGeometry {
  return sampleTrack(spec, lanes, Infinity);
}

/**
 * The sampled geometry without looking for crossings (`crossings` is empty): cheap even for a track that folds onto
 * itself, so an editor can preview a track that `validateTrack` refuses as too tight or too tangled.
 */
export function traceTrack(spec: TrackSpec, lanes: number): TrackGeometry {
  return sampleTrack(spec, lanes, 0);
}

function sampleTrack(spec: TrackSpec, lanes: number, stopCrossingsAfter: number): TrackGeometry {
  const points = resample(densePolyline(spec.points));
  const n = points.length;
  let length = 0;
  for (let i = 0; i < n; i++) {
    const p = ring(points, i);
    const q = ring(points, i + 1);
    length += Math.hypot(q.x - p.x, q.y - p.y);
  }
  const step = length / n;

  const headings = points.map((_, i) => {
    const p = ring(points, i - 1);
    const q = ring(points, i + 1);
    return Math.atan2(q.y - p.y, q.x - p.x);
  });
  // Guards keep a degenerate track (points on top of each other, `step` 0) finite; validation refuses it.
  const raw = headings.map((h, i) => (step > 0 ? wrapAngle(ring(headings, i + 1) - h) / step : 0));
  const window =
    step > 0
      ? Math.min(Math.floor((n - 1) / 2), Math.max(1, Math.round(CURVATURE_WINDOW / step)))
      : 1;
  const smoothed = raw.map((_, i) => {
    let sum = 0;
    for (let k = -window; k <= window; k++) sum += ring(raw, i + k);
    return sum / (2 * window + 1);
  });

  const samples: TrackSample[] = points.map((p, i) => {
    const heading = ring(headings, i);
    return {
      s: i * step,
      x: p.x,
      y: p.y,
      heading,
      nx: -Math.sin(heading),
      ny: Math.cos(heading),
      curvature: ring(smoothed, i),
    };
  });

  return {
    spec,
    lanes,
    length,
    halfWidth: halfWidthFor(lanes),
    samples,
    crossings: markFlat(findCrossings(samples, step, stopCrossingsAfter), spec.flat),
  };
}

/** The centre-line sample at any distance (wrapped onto one lap), interpolated between table entries. */
export function sampleAt(track: TrackGeometry, s: number): TrackSample {
  const { samples, length } = track;
  const n = samples.length;
  const step = length / n;
  const w = wrapS(s, length);
  const i = Math.min(n - 1, Math.floor(w / step));
  const f = (w - i * step) / step;
  const a = ring(samples, i);
  const b = ring(samples, i + 1);
  const heading = a.heading + wrapAngle(b.heading - a.heading) * f;
  return {
    s: w,
    x: a.x + (b.x - a.x) * f,
    y: a.y + (b.y - a.y) * f,
    heading,
    nx: -Math.sin(heading),
    ny: Math.cos(heading),
    curvature: a.curvature + (b.curvature - a.curvature) * f,
  };
}

/** Where a car on `lane` (0-based) is drawn at distance `s`. */
export function poseAt(track: TrackGeometry, s: number, lane: number): Pose {
  const c = sampleAt(track, s);
  const offset = laneOffset(track.lanes, lane);
  return { x: c.x + c.nx * offset, y: c.y + c.ny * offset, heading: c.heading };
}

/** Absolute smoothed curvature at distance `s`: what the curve speed limit is computed from. */
export function curvatureAt(track: TrackGeometry, s: number): number {
  return Math.abs(sampleAt(track, s).curvature);
}

/** Every rule `validateTrack` checks, in the order it checks them. */
export const TRACK_ISSUE_CODES = [
  'POINT_COUNT',
  'NOT_FINITE',
  'TOO_LONG',
  'TOO_SHORT',
  'OUT_OF_BOUNDS',
  'TOO_TIGHT',
  'TOO_MANY_CROSSINGS',
  'CROSSING_ANGLE',
  'CROSSING_IN_CURVE',
  'CROSSING_NEAR_START',
  'FLAT_MISSING',
  'OVERLAP',
] as const;
export type TrackIssueCode = (typeof TRACK_ISSUE_CODES)[number];

/**
 * The numbers each issue quotes, rounded: distances and radii in virtual pixels, angles in degrees. An interface
 * phrases the issue in its own language from the code and these (the track editor, GDD §6).
 */
export interface TrackIssueParams {
  POINT_COUNT: { count: number; min: number; max: number };
  NOT_FINITE: Record<string, never>;
  TOO_LONG: { length: number; max: number };
  TOO_SHORT: { length: number; min: number };
  /** `margin`: the least distance from the centre line to every edge for this many lanes. */
  OUT_OF_BOUNDS: { margin: number };
  TOO_TIGHT: { radius: number; min: number };
  TOO_MANY_CROSSINGS: { max: number };
  CROSSING_ANGLE: { angle: number; min: number };
  /** `radius`: the least radius around the crossover; `reach`: how far on each side it applies. */
  CROSSING_IN_CURVE: { radius: number; reach: number };
  CROSSING_NEAR_START: { clearance: number };
  /** `count`: the crossings the track has; `index`: the first flat crossing named beyond them, from 1. */
  FLAT_MISSING: { count: number; index: number };
  /** `distance`: between the two centre lines; `min`: what they need. */
  OVERLAP: { distance: number; min: number };
}

/** A place on the track, in virtual pixels (rounded). */
export interface TrackPlace {
  readonly x: number;
  readonly y: number;
}

export type TrackIssue = {
  [C in TrackIssueCode]: {
    readonly code: C;
    /**
     * English diagnostics for developers and tests. The platform answers an invalid configuration with the field
     * path only (`track`); the track editor phrases the issue from `code` and `params` instead.
     */
    readonly message: string;
    readonly params: Readonly<TrackIssueParams[C]>;
    /** Where the problem is: none, one place, or two for `OVERLAP`. */
    readonly places: readonly TrackPlace[];
  };
}[TrackIssueCode];

/** The limits `validateTrack` applies (GDD §6, "Validation"). Distances in virtual pixels. */
export const TRACK_LIMITS = {
  minPoints: 4,
  maxPoints: 64,
  /** Free space between the asphalt and the edge of the 1600 × 900 space. */
  boundsMargin: 8,
  /** The radius of curvature must stay at least `halfWidth + radiusMargin`, so the inner lane cannot fold. */
  radiusMargin: 12,
  /** Grass between two parts of the track that do not cross: centre lines at least `2 × halfWidth + gap` apart. */
  overlapGap: 8,
  /** Smallest angle between the two passes of a crossover. */
  minCrossingAngle: Math.PI / 6,
  /** Smallest radius of curvature on either pass around a crossover (over the bridge length plus `crossingRunOff`). */
  crossingMinRadius: 300,
  /** Straight-ish run beyond each end of the bridge, along each pass. */
  crossingRunOff: 16,
  /** Smallest distance along the track between a crossover and the start/finish line, on either pass. */
  crossingStartClearance: 200,
  maxCrossings: MAX_CROSSINGS,
  /** Shortest lap (centre-line length). */
  minLength: 1500,
  /**
   * Longest control polygon (the distances between consecutive points, back to the first). Checked before the
   * spline is sampled, so a crafted track cannot make validation slow. The presets are 3,000 to 4,300 px long.
   */
  maxLength: 16000,
} as const;

const round = (value: number): number => Math.round(value);
const near = (p: { x: number; y: number }): string => `near (${round(p.x)}, ${round(p.y)})`;
const place = (p: { x: number; y: number }): TrackPlace => ({ x: round(p.x), y: round(p.y) });
const degrees = (radians: number): number => Math.round((radians * 180) / Math.PI);

/** Half the length of the bridge along one pass: the part of it that lies over the other pass's asphalt. */
function bridgeHalfLength(halfWidth: number, angle: number): number {
  return halfWidth / Math.sin(Math.max(angle, TRACK_LIMITS.minCrossingAngle));
}

/**
 * Checks a configured track for `lanes` lanes (GDD §6, "Validation"). Returns no issues when the track is valid;
 * otherwise at most one issue per code, each with a message that says where and what to change.
 */
export function validateTrack(spec: TrackSpec, lanes: number): TrackIssue[] {
  const L = TRACK_LIMITS;
  const count = spec.points.length;
  if (count < L.minPoints || count > L.maxPoints) {
    return [
      {
        code: 'POINT_COUNT',
        message: `The track needs ${L.minPoints} to ${L.maxPoints} points; it has ${count}.`,
        params: { count, min: L.minPoints, max: L.maxPoints },
        places: [],
      },
    ];
  }
  if (!spec.points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) {
    return [
      {
        code: 'NOT_FINITE',
        message: 'Every point needs two finite numbers, [x, y].',
        params: {},
        places: [],
      },
    ];
  }

  let polygon = 0;
  for (let i = 0; i < count; i++) {
    const [x0, y0] = ring(spec.points, i);
    const [x1, y1] = ring(spec.points, i + 1);
    polygon += Math.hypot(x1 - x0, y1 - y0);
  }
  if (polygon > L.maxLength) {
    return [
      {
        code: 'TOO_LONG',
        message: `The points are about ${round(polygon)} px apart in total, around the loop; at most ${L.maxLength} px.`,
        params: { length: round(polygon), max: L.maxLength },
        places: [],
      },
    ];
  }

  const issues: TrackIssue[] = [];
  // Crossings come later, and only for a track that does not fold onto itself.
  const centreLine = sampleTrack(spec, lanes, 0);
  const { samples, length, halfWidth } = centreLine;

  if (!(length >= L.minLength)) {
    issues.push({
      code: 'TOO_SHORT',
      message: `The lap is about ${round(length)} px long; it must be at least ${L.minLength} px. Spread the points further apart.`,
      params: { length: round(length), min: L.minLength },
      places: [],
    });
    // On a degenerate track (points on top of each other) the other measures mean nothing.
    if (!(length >= 8 * SAMPLE_STEP)) return issues;
  }

  const room = halfWidth + L.boundsMargin;
  const outside = samples.find(
    (p) =>
      p.x < room || p.y < room || p.x > TRACK_SPACE.width - room || p.y > TRACK_SPACE.height - room,
  );
  if (outside) {
    issues.push({
      code: 'OUT_OF_BOUNDS',
      message:
        `The track goes too close to the edge of the ${TRACK_SPACE.width} × ${TRACK_SPACE.height} space ${near(outside)}: ` +
        `with ${lanes} lanes its centre line must stay at least ${round(room)} px from every edge.`,
      params: { margin: round(room) },
      places: [place(outside)],
    });
  }

  const minRadius = halfWidth + L.radiusMargin;
  let tightest: TrackSample | undefined;
  for (const p of samples) {
    if (
      Math.abs(p.curvature) * minRadius > 1 &&
      (!tightest || Math.abs(p.curvature) > Math.abs(tightest.curvature))
    ) {
      tightest = p;
    }
  }
  if (tightest) {
    issues.push({
      code: 'TOO_TIGHT',
      message:
        `The curve ${near(tightest)} is too tight for ${lanes} lanes: its radius is about ${round(1 / Math.abs(tightest.curvature))} px ` +
        `and must be at least ${round(minRadius)} px. Move the points around it further apart.`,
      params: { radius: round(1 / Math.abs(tightest.curvature)), min: round(minRadius) },
      places: [place(tightest)],
    });
    // A track that folds back on itself (at worst, back and forth along one line) makes the crossing and overlap
    // searches slow and their answers meaningless, so stop here.
    return issues;
  }

  // One crossing more than allowed is enough to refuse the track; finding the rest would only cost time.
  const crossings = findCrossings(samples, length / samples.length, L.maxCrossings + 1);
  const track: TrackGeometry = { ...centreLine, crossings };
  if (crossings.length > L.maxCrossings) {
    issues.push({
      code: 'TOO_MANY_CROSSINGS',
      message: `The track crosses itself more than ${L.maxCrossings} times; at most ${L.maxCrossings} crossovers are allowed.`,
      params: { max: L.maxCrossings },
      places: [],
    });
    // A tangle: the finer crossover and overlap checks would only repeat it (and get slow), so stop here.
    return issues;
  }
  const shallow = crossings.find((c) => c.angle < L.minCrossingAngle);
  if (shallow) {
    issues.push({
      code: 'CROSSING_ANGLE',
      message:
        `The track crosses itself ${near(shallow)} at about ${degrees(shallow.angle)}°; ` +
        `a crossover needs at least ${degrees(L.minCrossingAngle)}°.`,
      params: { angle: degrees(shallow.angle), min: degrees(L.minCrossingAngle) },
      places: [place(shallow)],
    });
  }
  const step = length / samples.length;
  const curved = crossings.find((c) => {
    const reach = bridgeHalfLength(halfWidth, c.angle) + L.crossingRunOff;
    for (const s of [c.sUnder, c.sOver]) {
      for (let d = -reach; d <= reach; d += step) {
        if (curvatureAt(track, s + d) * L.crossingMinRadius > 1) return true;
      }
    }
    return false;
  });
  if (curved) {
    const reach = bridgeHalfLength(halfWidth, curved.angle) + L.crossingRunOff;
    issues.push({
      code: 'CROSSING_IN_CURVE',
      message:
        `The crossover ${near(curved)} is on a curve: both passes must be nearly straight (radius at least ` +
        `${L.crossingMinRadius} px) for about ${round(reach)} px on each side of it.`,
      params: { radius: L.crossingMinRadius, reach: round(reach) },
      places: [place(curved)],
    });
  }
  const early = crossings.find(
    (c) =>
      Math.min(c.sUnder, length - c.sUnder) < L.crossingStartClearance ||
      Math.min(c.sOver, length - c.sOver) < L.crossingStartClearance,
  );
  if (early) {
    issues.push({
      code: 'CROSSING_NEAR_START',
      message:
        `The crossover ${near(early)} is too close to the start/finish line (the first point): ` +
        `keep it at least ${L.crossingStartClearance} px away along the track, on both passes.`,
      params: { clearance: L.crossingStartClearance },
      places: [place(early)],
    });
  }

  const missing = (spec.flat ?? []).find((index) => index >= crossings.length);
  if (missing !== undefined) {
    issues.push({
      code: 'FLAT_MISSING',
      message:
        `Crossing ${missing + 1} is set to flat, but the track crosses itself ${crossings.length} time(s). ` +
        'Set only existing crossings to flat.',
      params: { count: crossings.length, index: missing + 1 },
      places: [],
    });
  }

  const first = overlaps(track, crossings).next();
  const overlap = first.done ? undefined : first.value;
  if (overlap) {
    issues.push({
      code: 'OVERLAP',
      message:
        `Two parts of the track are too close ${near(overlap.a)} and ${near(overlap.b)}: their centre lines are ` +
        `${round(overlap.distance)} px apart and need at least ${round(overlap.limit)} px with ${lanes} lanes. ` +
        'Move them apart, or make them cross.',
      params: { distance: round(overlap.distance), min: round(overlap.limit) },
      places: [place(overlap.a), place(overlap.b)],
    });
  }

  return issues;
}

/** What `trackViolation` gives a track it cannot measure: too few or too many points, or far too long. */
export const UNMEASURABLE_VIOLATION = 1e9;

/** Weight of each crossover beyond `maxCrossings`, in the units of `trackViolation`. */
const EXTRA_CROSSING_WEIGHT = 100;

/** Added while a track is too tight: the crossover and overlap rules it has yet to pass, unmeasured. */
const TIGHT_WEIGHT = 150;

/** Crossings counted at most when measuring a tangle, so a track that folds onto itself stays cheap to measure. */
const COUNTED_CROSSINGS = TRACK_LIMITS.maxCrossings + 4;

/**
 * How far a track is from passing `validateTrack`, as one number: 0 exactly when it passes, larger the more it misses.
 * Unlike the issues, which name the worst place of each rule, it adds up every rule over the whole track (each
 * sample's shortfall, in virtual pixels, per 100 px of track), so a change that mends one of several bad spots
 * counts as progress. It also measures the crossovers and overlaps of a track that is still too tight, which
 * `validateTrack` leaves unchecked. The track editor ranks its fix suggestions with it (GDD §6).
 */
export function trackViolation(spec: TrackSpec, lanes: number): number {
  const L = TRACK_LIMITS;
  const count = spec.points.length;
  if (count < L.minPoints || count > L.maxPoints) return UNMEASURABLE_VIOLATION;
  if (!spec.points.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))) {
    return UNMEASURABLE_VIOLATION;
  }
  let polygon = 0;
  for (let i = 0; i < count; i++) {
    const [x0, y0] = ring(spec.points, i);
    const [x1, y1] = ring(spec.points, i + 1);
    polygon += Math.hypot(x1 - x0, y1 - y0);
  }
  if (polygon > L.maxLength) return UNMEASURABLE_VIOLATION + polygon;

  const centreLine = sampleTrack(spec, lanes, 0);
  const { samples, length, halfWidth } = centreLine;
  if (!(length >= 8 * SAMPLE_STEP)) return UNMEASURABLE_VIOLATION;
  const step = length / samples.length;
  /** A shortfall that applies along the track, per 100 px of it. */
  const along = (shortfall: number): number => (shortfall * step) / 100;

  let total = Math.max(0, L.minLength - length);

  const room = halfWidth + L.boundsMargin;
  const minRadius = halfWidth + L.radiusMargin;
  let tight = 0;
  for (const p of samples) {
    const edge = Math.min(p.x, p.y, TRACK_SPACE.width - p.x, TRACK_SPACE.height - p.y);
    if (edge < room) total += along(room - edge);
    const curvature = Math.abs(p.curvature);
    if (curvature * minRadius > 1) tight += along(minRadius - 1 / curvature);
  }
  // As in `validateTrack`, a track that folds onto itself is not searched for crossovers and overlaps: slow, and
  // meaningless until the curves open up. Their weight stands in for what is left to check.
  if (tight > 0) return total + tight + TIGHT_WEIGHT;

  const crossings = findCrossings(samples, step, COUNTED_CROSSINGS);
  total += Math.max(0, crossings.length - L.maxCrossings) * EXTRA_CROSSING_WEIGHT;
  const track: TrackGeometry = { ...centreLine, crossings };
  for (const c of crossings) {
    if (c.angle < L.minCrossingAngle) total += ((L.minCrossingAngle - c.angle) * 180) / Math.PI;
    const reach = bridgeHalfLength(halfWidth, c.angle) + L.crossingRunOff;
    for (const s of [c.sUnder, c.sOver]) {
      for (let d = -reach; d <= reach; d += step) {
        const curvature = curvatureAt(track, s + d);
        if (curvature * L.crossingMinRadius > 1) {
          total += along(L.crossingMinRadius - 1 / curvature);
        }
      }
      total += Math.max(0, L.crossingStartClearance - Math.min(s, length - s));
    }
  }
  for (const { distance, limit } of overlaps(track, crossings)) total += along(limit - distance);
  return total;
}

/**
 * The pairs (in race order) of non-neighbouring parts of the track whose centre lines are nearer than the track width
 * plus `overlapGap`, ignoring the crossovers themselves. A pair counts when `b` is the nearest point to `a` on its own
 * part of the track (a local minimum of the distance), so a curve is never compared with itself.
 */
function* overlaps(
  track: TrackGeometry,
  crossings: readonly TrackCrossing[],
): Generator<{ a: TrackSample; b: TrackSample; distance: number; limit: number }, void> {
  const { samples, length, halfWidth } = track;
  const n = samples.length;
  const limit = 2 * halfWidth + TRACK_LIMITS.overlapGap;
  const grid = new SampleGrid(limit);
  samples.forEach((p, i) => {
    grid.add(i, p.x, p.y, p.x, p.y);
  });
  // Around a crossover the two passes come within `limit` of each other for `limit / sin(angle)` along each pass.
  const nearCrossing = crossings.map((c) => ({
    c,
    reach: limit / Math.sin(Math.max(c.angle, Math.PI / 36)) + 2 * SAMPLE_STEP,
  }));
  const excused = (a: TrackSample, b: TrackSample): boolean =>
    nearCrossing.some(
      ({ c, reach }) =>
        (arcGap(a.s, c.sUnder, length) < reach && arcGap(b.s, c.sOver, length) < reach) ||
        (arcGap(a.s, c.sOver, length) < reach && arcGap(b.s, c.sUnder, length) < reach),
    );

  // The inner loop runs for every sample against all its neighbours in the grid, so it first drops its own stretch of
  // track by index (a sample is `step` long), then compares squared distances.
  const limitSquared = limit * limit;
  const ownStretch = Math.floor(limit / (length / n)) - 1;
  for (let i = 0; i < n; i++) {
    const a = ring(samples, i);
    const squaredTo = (j: number): number => {
      const b = ring(samples, j);
      return (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
    };
    for (const cell of grid.cellsIn(a.x - limit, a.y - limit, a.x + limit, a.y + limit)) {
      for (const j of cell) {
        const apart = Math.abs(i - j);
        if (apart <= ownStretch || n - apart <= ownStretch) continue;
        const b = ring(samples, j);
        const squared = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
        if (squared >= limitSquared || arcGap(a.s, b.s, length) <= limit) continue;
        if (squaredTo(j - 1) < squared || squaredTo(j + 1) < squared) continue;
        if (excused(a, b)) continue;
        yield { a, b, distance: Math.sqrt(squared), limit };
      }
    }
  }
}
