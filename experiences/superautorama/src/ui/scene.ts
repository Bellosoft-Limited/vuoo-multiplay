// The rendering seam (GDD §12). Pure: turns the track geometry, the interpolated cars and the time into a `Scene`,
// a list of layers of plain shapes in the 1600 × 900 virtual space, with every car pose already resolved. A
// `Renderer` only draws shapes, so the engine can be replaced without touching the game.
//
// The look follows the "Slot Circuit Sketch": grass with tufts, a stroked track (soft shadow, white border, kerbs,
// asphalt, dashed lane dividers, a slot down each lane), a checkered start line, tyre rows, trees and flat toy cars.
// Kerbs run exactly where a car at top speed flies off at the room's difficulty.
// Scenery is placed from a seed derived from the track, so every screen draws the same scenery.
import { superautoramaConfigurationSchema, TRACK_SPACE, type CarStatus } from '../contracts.js';
import { deslotCurvature } from '../rules/physics.js';
import {
  laneOffset,
  poseAt,
  sampleAt,
  wrapS,
  type TrackCrossing,
  type TrackGeometry,
  type TrackSpec,
} from '../rules/track.js';
import { laneColor } from './colors.js';

// ---------------------------------------------------------------------------------------------------------------
// Shapes and layers.

export interface Stroke {
  readonly color: string;
  readonly width: number;
  /** Dash pattern (`setLineDash`); omitted for a solid line. */
  readonly dash?: readonly number[];
  readonly cap?: 'butt' | 'round' | 'square';
}

/**
 * A soft drop shadow cast by a shape, in virtual pixels: `dx`, `dy` offset it on screen (whatever the group's
 * rotation, so light always comes from the same side) and `blur` softens its edge.
 */
export interface Shadow {
  readonly color: string;
  readonly blur: number;
  readonly dx: number;
  readonly dy: number;
}

/** A polyline through `points` (`[x0, y0, x1, y1, …]`), optionally closed; a closed one may be filled. */
export interface PolylineShape {
  readonly kind: 'polyline';
  readonly points: readonly number[];
  readonly closed: boolean;
  readonly fill?: string;
  readonly stroke?: Stroke;
  /** Cast by the fill when there is one, otherwise by the stroke. */
  readonly shadow?: Shadow;
}

export interface CircleShape {
  readonly kind: 'circle';
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly fill?: string;
  readonly stroke?: Stroke;
  /** Cast by the fill when there is one, otherwise by the stroke. */
  readonly shadow?: Shadow;
}

/** An axis-aligned rectangle (in its group's frame), `x`, `y` being the top-left corner; `r` rounds the corners. */
export interface RectShape {
  readonly kind: 'rect';
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly r?: number;
  readonly fill?: string;
  readonly stroke?: Stroke;
  /** Cast by the fill when there is one, otherwise by the stroke. */
  readonly shadow?: Shadow;
}

/** Children drawn translated to `x`, `y` and rotated by `angle` (radians), at `alpha` opacity. */
export interface GroupShape {
  readonly kind: 'group';
  readonly x: number;
  readonly y: number;
  readonly angle: number;
  readonly alpha?: number;
  readonly children: readonly Shape[];
}

export type Shape = PolylineShape | CircleShape | RectShape | GroupShape;

export type LayerName =
  'grass' | 'track' | 'carsUnder' | 'bridges' | 'scenery' | 'cars' | 'overlays';

export interface Layer {
  readonly name: LayerName;
  readonly shapes: readonly Shape[];
  /**
   * The same array (by identity) on every frame while the track does not change: a renderer may cache it as a
   * bitmap and redraw it only when the identity or the canvas size changes.
   */
  readonly static: boolean;
}

/** A rectangle of the virtual space, in virtual pixels. */
export interface ViewRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Scene {
  readonly width: number;
  readonly height: number;
  /**
   * The part of the virtual space to show, fitted to the surface (letterboxed); the whole space when absent. It may
   * reach past the space: what lies there is `background`.
   */
  readonly view?: ViewRect;
  /** Background outside the virtual space (letterboxing). */
  readonly background: string;
  /** Drawn in order: grass, track, cars under bridges, bridges, scenery, cars, overlays. */
  readonly layers: readonly Layer[];
}

// ---------------------------------------------------------------------------------------------------------------
// Palette and sizes (virtual pixels; the sketch was 530 wide, so its sizes are scaled about ×3).

export const COLORS = {
  letterbox: 'rgb(96,121,44)',
  grass: 'rgb(112,140,52)',
  tuft: 'rgb(126,156,60)',
  border: 'rgb(245,245,245)',
  kerb: 'rgb(214,40,40)',
  asphalt: 'rgb(62,64,68)',
  divider: 'rgb(235,235,235)',
  braid: 'rgb(150,154,160)',
  slot: 'rgb(16,16,18)',
  rail: 'rgb(132,137,146)',
  /** The box painted on a flat crossing, where cars from both passes can crash. */
  junction: 'rgb(250,200,20)',
  checkerDark: 'rgb(20,20,20)',
  checkerLight: 'rgb(250,250,250)',
  tyre: 'rgb(214,40,40)',
  tyreAlt: 'rgb(245,245,245)',
  tyreHole: 'rgb(30,30,30)',
  tree: 'rgb(118,150,48)',
  treeLight: 'rgb(150,180,70)',
  windscreen: 'rgb(30,40,60)',
  headlight: 'rgb(255,240,180)',
  skid: 'rgba(25,25,25,0.4)',
  lightHousing: 'rgb(28,30,34)',
  lightOff: 'rgb(70,24,24)',
  lightRed: 'rgb(235,40,40)',
  lightGreen: 'rgb(60,220,90)',
  banana: 'rgb(255,214,48)',
  bananaShade: 'rgb(226,164,24)',
  bananaLight: 'rgb(255,243,170)',
  bananaEdge: 'rgb(96,62,14)',
  bananaStem: 'rgb(124,104,40)',
  shieldRing: 'rgb(95,211,255)',
  shieldFill: 'rgba(95,211,255,0.18)',
  boostGlow: 'rgba(255,200,60,0.35)',
  boostTrail: 'rgba(255,150,30,0.55)',
} as const;

const BORDER = 6;
/** Soft shadows, light from the top left: small offsets and a wide blur, so a bend casts an even soft edge. */
export const SHADOWS = {
  track: { color: 'rgba(0,0,0,0.4)', blur: 12, dx: 3, dy: 4 },
  tree: { color: 'rgba(0,0,0,0.3)', blur: 10, dx: 4, dy: 6 },
  tyre: { color: 'rgba(0,0,0,0.35)', blur: 3, dx: 1, dy: 1.5 },
  car: { color: 'rgba(0,0,0,0.4)', blur: 5, dx: 2, dy: 3 },
} as const satisfies Record<string, Shadow>;
/**
 * The bridge's shadow on the ground below: the deck moved by `dx`, `dy` (same light as SHADOWS) where it is
 * highest, in `bands` layers that each reach a little less far, so it darkens towards the deck.
 */
export const BRIDGE_SHADOW = { color: 'rgba(0,0,0,0.036)', dx: 10, dy: 16, bands: 16 } as const;
/** Length of one kerb stripe, measured along the edge it sits on. */
const KERB_STRIPE = 14;
/** Width of the steel braid on each lane's centre line, and of the dark slot down its middle. */
const BRAID_WIDTH = 7;
const SLOT_WIDTH = 2.5;
const DIVIDER_DASH = [16, 16] as const;
/** Curvature (1 / radius) from which a stretch is a real bend: it gets tyre rows. */
const BEND_CURVATURE = 1 / 450;
const BEND_MIN_LENGTH = 60;
/** Difficulty when none is given: the configuration's default. */
const DEFAULT_DIFFICULTY = superautoramaConfigurationSchema.parse({}).difficulty;
export const CAR_LENGTH = 32;
export const CAR_WIDTH = 17;
const TYRE_R = 9;
const TYRE_GAP = 2 * TYRE_R + 2;
const TUFTS = 260;
const TREES = 18;

/** How long a deslotted car flies along the tangent before it sits beside the track (GDD §5). */
export const FLY_OFF_MS = 600;
/** Speed the warning wobble oscillates at, in turns per second. */
const WOBBLE_HZ = 9;

// ---------------------------------------------------------------------------------------------------------------
// Deterministic randomness: a seed from the track, so every screen places the same scenery.

/** FNV-1a over the control points and the lane count. */
export function trackSeed(spec: TrackSpec, lanes: number): number {
  let hash = 0x811c9dc5;
  const mix = (value: number) => {
    hash ^= Math.round(value * 10) & 0xffffffff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  };
  mix(lanes);
  for (const [x, y] of spec.points) {
    mix(x);
    mix(y);
  }
  return hash >>> 0;
}

/** Mulberry32: small, fast and identical on every JavaScript engine. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let r = Math.imul(state ^ (state >>> 15), 1 | state);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Track paths.

/** The path at `offset` from the centre line (along the left normal) over the whole lap. */
function offsetLoop(track: TrackGeometry, offset: number): number[] {
  const points: number[] = [];
  for (const sample of track.samples) {
    points.push(sample.x + sample.nx * offset, sample.y + sample.ny * offset);
  }
  return points;
}

/** The path at `offset` between `from` and `to` (arc length, may wrap), sampled every 4 px. */
function offsetSpan(track: TrackGeometry, from: number, to: number, offset: number): number[] {
  const points: number[] = [];
  const steps = Math.max(1, Math.ceil((to - from) / 4));
  for (let k = 0; k <= steps; k++) {
    const sample = sampleAt(track, from + ((to - from) * k) / steps);
    points.push(sample.x + sample.nx * offset, sample.y + sample.ny * offset);
  }
  return points;
}

/** Offsets of the dashed lines between neighbouring lanes. */
function separatorOffsets(lanes: number): number[] {
  const offsets: number[] = [];
  for (let i = 0; i < lanes - 1; i++) {
    offsets.push((laneOffset(lanes, i) + laneOffset(lanes, i + 1)) / 2);
  }
  return offsets;
}

/**
 * Asphalt, dashed lane dividers and the slot down each lane (a steel braid with a dark groove in the middle) for one
 * path builder.
 */
function surfaceShapes(
  lanes: number,
  width: number,
  path: (offset: number) => number[],
  closed: boolean,
  cap: Stroke['cap'],
): Shape[] {
  const shapes: Shape[] = [
    { kind: 'polyline', points: path(0), closed, stroke: { color: COLORS.asphalt, width, cap } },
  ];
  for (const offset of separatorOffsets(lanes)) {
    shapes.push({
      kind: 'polyline',
      points: path(offset),
      closed,
      stroke: { color: COLORS.divider, width: 2.5, dash: DIVIDER_DASH, cap: 'butt' },
    });
  }
  for (let lane = 0; lane < lanes; lane++) {
    const points = path(laneOffset(lanes, lane));
    shapes.push(
      {
        kind: 'polyline',
        points,
        closed,
        stroke: { color: COLORS.braid, width: BRAID_WIDTH, cap: 'butt' },
      },
      {
        kind: 'polyline',
        points,
        closed,
        stroke: { color: COLORS.slot, width: SLOT_WIDTH, cap: 'butt' },
      },
    );
  }
  return shapes;
}

interface CurveRun {
  /** Arc length where the run starts and ends (`to` may exceed the lap length when it wraps). */
  readonly from: number;
  readonly to: number;
  /** +1 when the curve turns towards the left normal, -1 otherwise. */
  readonly sign: number;
  readonly peak: number;
}

/** Runs of consecutive samples whose absolute curvature is at least `threshold`, merged across the start line. */
export function curveRuns(track: TrackGeometry, threshold: number, minLength = 40): CurveRun[] {
  const { samples, length } = track;
  const n = samples.length;
  const step = length / n;
  const hot = samples.map((sample) => Math.abs(sample.curvature) >= threshold);
  if (hot.every(Boolean)) return [];
  // Start scanning just after a cold sample, so a run crossing the start line is not split.
  const start = hot.findIndex((value) => !value);
  const runs: CurveRun[] = [];
  let runStart = -1;
  let sum = 0;
  let peak = 0;
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n;
    const sample = samples[i];
    if (sample && hot[i]) {
      if (runStart < 0) {
        runStart = start + k;
        sum = 0;
        peak = 0;
      }
      sum += sample.curvature;
      peak = Math.max(peak, Math.abs(sample.curvature));
    } else if (runStart >= 0) {
      const from = runStart * step;
      const to = (start + k) * step;
      if (to - from >= minLength) {
        const wrapped = wrapS(from, length);
        runs.push({ from: wrapped, to: wrapped + (to - from), sign: Math.sign(sum) || 1, peak });
      }
      runStart = -1;
    }
  }
  return runs;
}

/**
 * The stretches where a car at top speed flies off at `difficulty`: the curve limit (GDD §5) is below `V_MAX`. A bend
 * exactly at the limit is still flat out, so it is not one. A lap that is all such stretch is one run over the lap.
 */
export function deslotRuns(track: TrackGeometry, difficulty: number): CurveRun[] {
  const threshold = deslotCurvature(difficulty) * (1 + 1e-9);
  if (track.samples.every((sample) => Math.abs(sample.curvature) >= threshold)) {
    const peak = Math.max(...track.samples.map((sample) => Math.abs(sample.curvature)));
    return [{ from: 0, to: track.length, sign: 1, peak }];
  }
  return curveRuns(track, threshold, 0);
}

/** Smallest distance from a point to the centre line (coarse: every other sample). */
function distanceToTrack(track: TrackGeometry, x: number, y: number): number {
  let best = Infinity;
  const { samples } = track;
  for (let i = 0; i < samples.length; i += 2) {
    const sample = samples[i];
    if (!sample) continue;
    const d = (sample.x - x) ** 2 + (sample.y - y) ** 2;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}

/** Extra length of a bridge beyond the width of the road it spans, on each side. */
const BRIDGE_MARGIN = 18;

/** Width of the guard rail along each side of a bridge, outside the white edge line. */
const RAIL = 4;

/** Half the arc length of the bridge deck at a crossing. */
export function bridgeHalfSpan(track: TrackGeometry, angle: number): number {
  return (track.halfWidth + BORDER) / Math.max(Math.sin(angle), 0.5) + BRIDGE_MARGIN;
}

// ---------------------------------------------------------------------------------------------------------------
// Static layers: everything that depends only on the track.

export interface StaticScene {
  readonly track: TrackGeometry;
  readonly grass: Layer;
  readonly road: Layer;
  readonly bridges: Layer;
  readonly scenery: Layer;
  /** Centre of the countdown lights on free grass, or `null` when none fits (the HUD shows them instead). */
  readonly lightsAt: { readonly x: number; readonly y: number } | null;
}

function grassLayer(track: TrackGeometry, random: () => number): Layer {
  const shapes: Shape[] = [
    {
      kind: 'rect',
      x: 0,
      y: 0,
      w: TRACK_SPACE.width,
      h: TRACK_SPACE.height,
      fill: COLORS.grass,
    },
  ];
  const clear = track.halfWidth + BORDER + 4;
  for (let i = 0; i < TUFTS; i++) {
    const x = random() * TRACK_SPACE.width;
    const y = random() * TRACK_SPACE.height;
    const r = 3 + random() * 4.2;
    if (distanceToTrack(track, x, y) < clear + r) continue;
    shapes.push({ kind: 'circle', x, y, r, fill: COLORS.tuft });
  }
  return { name: 'grass', shapes, static: true };
}

function checkeredLine(track: TrackGeometry): Shape {
  const start = sampleAt(track, 0);
  const across = 6;
  const size = (track.halfWidth * 2) / across;
  const children: Shape[] = [];
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < across; col++) {
      children.push({
        kind: 'rect',
        x: (row - 1) * size,
        y: -track.halfWidth + col * size,
        w: size,
        h: size,
        fill: (row + col) % 2 === 0 ? COLORS.checkerDark : COLORS.checkerLight,
      });
    }
  }
  return { kind: 'group', x: start.x, y: start.y, angle: start.heading, children };
}

/**
 * Red kerb stripes over the white border on both edges of a bend, as filled quads. Stripes are measured along each
 * edge, not the centre line, so they keep the same length on the outside and the inside of a tight bend; each edge
 * gets an odd count, so its kerb starts and ends red. The white stripes are the border below.
 */
function kerbStripes(track: TrackGeometry, from: number, to: number): Shape[] {
  const shapes: Shape[] = [];
  const steps = Math.max(1, Math.ceil((to - from) / 2));
  const at = (k: number) => from + ((to - from) * k) / steps;
  for (const side of [-1, 1]) {
    const inner = side * track.halfWidth;
    const outer = side * (track.halfWidth + BORDER);
    const middle = (inner + outer) / 2;
    // Edge length walked so far at each step, along the middle of the band.
    const walked = [0];
    let previous = sampleAt(track, at(0));
    for (let k = 1; k <= steps; k++) {
      const sample = sampleAt(track, at(k));
      const dx = sample.x + sample.nx * middle - (previous.x + previous.nx * middle);
      const dy = sample.y + sample.ny * middle - (previous.y + previous.ny * middle);
      walked.push((walked[k - 1] ?? 0) + Math.hypot(dx, dy));
      previous = sample;
    }
    const total = walked[steps] ?? 0;
    // The odd count nearest the stripe length, so the kerb starts and ends red.
    const count = 2 * Math.max(0, Math.round((total / KERB_STRIPE - 1) / 2)) + 1;
    const stripe = total / count;
    // Arc length on the centre line where the edge has walked `length`.
    let cursor = 0;
    const sAt = (length: number) => {
      while (cursor < steps - 1 && (walked[cursor + 1] ?? 0) < length) cursor++;
      const a = walked[cursor] ?? 0;
      const b = walked[cursor + 1] ?? a;
      const t = b > a ? Math.min(Math.max((length - a) / (b - a), 0), 1) : 0;
      return at(cursor + t);
    };
    for (let index = 0; index < count; index += 2) {
      const start = sAt(index * stripe);
      const end = sAt((index + 1) * stripe);
      const near = offsetSpan(track, start, end, inner);
      const far = offsetSpan(track, start, end, outer);
      const points = [...near];
      for (let i = far.length - 2; i >= 0; i -= 2) points.push(far[i] ?? 0, far[i + 1] ?? 0);
      shapes.push({ kind: 'polyline', points, closed: true, fill: COLORS.kerb });
    }
  }
  return shapes;
}

function roadLayer(track: TrackGeometry, kerbs: readonly CurveRun[]): Layer {
  const width = track.halfWidth * 2;
  const loop = (offset: number) => offsetLoop(track, offset);
  const centre = loop(0);
  const shapes: Shape[] = [
    {
      kind: 'polyline',
      points: centre,
      closed: true,
      stroke: { color: COLORS.border, width: width + BORDER * 2 },
      shadow: SHADOWS.track,
    },
  ];
  for (const run of kerbs) shapes.push(...kerbStripes(track, run.from, run.to));
  shapes.push(...surfaceShapes(track.lanes, width, loop, true, 'round'));
  for (const crossing of track.crossings)
    if (crossing.flat) shapes.push(...junctionShapes(track, crossing));
  shapes.push(checkeredLine(track));
  return { name: 'track', shapes, static: true };
}

/** Gap between the lines of the box on a flat crossing. */
const JUNCTION_HATCH = 34;

/**
 * A flat crossing: the square where both passes overlap is cleared of lane dividers and painted as a yellow
 * criss-cross box, the road marking for "do not stop here", with the slots of both passes running through it. In
 * the crossing's own coordinates (`u` along the under pass, `v` along the over pass) the overlap is the square
 * |u|, |v| ≤ halfWidth / sin(angle).
 */
function junctionShapes(track: TrackGeometry, crossing: TrackCrossing): Shape[] {
  const sin = Math.max(Math.sin(crossing.angle), 0.2);
  const k = track.halfWidth / sin;
  const tangent = (s: number) => {
    const sample = sampleAt(track, s);
    return { x: sample.ny, y: -sample.nx };
  };
  const a = tangent(crossing.sUnder);
  const b = tangent(crossing.sOver);
  const at = (u: number, v: number) => [
    crossing.x + a.x * u + b.x * v,
    crossing.y + a.y * u + b.y * v,
  ];
  const line = (points: number[], width: number): Shape => ({
    kind: 'polyline',
    points,
    closed: false,
    stroke: { color: COLORS.junction, width, cap: 'butt' },
  });
  const shapes: Shape[] = [
    {
      kind: 'polyline',
      points: [...at(-k, -k), ...at(k, -k), ...at(k, k), ...at(-k, k)],
      closed: true,
      fill: COLORS.asphalt,
    },
  ];
  // Diagonals u ± v = c, each cut to the square.
  const count = Math.max(1, Math.round((2 * k) / JUNCTION_HATCH));
  for (let i = -count; i <= count; i++) {
    const c = (i * 2 * k) / (2 * count);
    const lo = Math.max(-k, c - k);
    const hi = Math.min(k, c + k);
    if (hi - lo < 1) continue;
    shapes.push(line([...at(lo, c - lo), ...at(hi, c - hi)], 2));
    shapes.push(line([...at(lo, lo - c), ...at(hi, hi - c)], 2));
  }
  shapes.push({
    kind: 'polyline',
    points: [...at(-k, -k), ...at(k, -k), ...at(k, k), ...at(-k, k)],
    closed: true,
    stroke: { color: COLORS.junction, width: 4, cap: 'butt' },
  });
  // The slots run on through the box: span enough of each pass to cross the whole square.
  const reach = k * (1 + Math.abs(Math.cos(crossing.angle))) + 4;
  for (const s of [crossing.sUnder, crossing.sOver]) {
    for (let lane = 0; lane < track.lanes; lane++) {
      const points = offsetSpan(track, s - reach, s + reach, laneOffset(track.lanes, lane));
      shapes.push(
        {
          kind: 'polyline',
          points,
          closed: false,
          stroke: { color: COLORS.braid, width: BRAID_WIDTH, cap: 'butt' },
        },
        {
          kind: 'polyline',
          points,
          closed: false,
          stroke: { color: COLORS.slot, width: SLOT_WIDTH, cap: 'butt' },
        },
      );
    }
  }
  return shapes;
}

/**
 * How high the deck is at arc length `s`, from 0 where it meets the ground at its ends to 1 over the road below
 * (the whole deck but the BRIDGE_MARGIN ramps at each end).
 */
function deckLift(s: number, centre: number, half: number): number {
  return Math.min(Math.max((half - Math.abs(s - centre)) / BRIDGE_MARGIN, 0), 1);
}

/**
 * The deck's outline moved along the light by its height, filled in BRIDGE_SHADOW bands; drawn before the deck,
 * which covers the part under itself. It falls on the road below and the grass beside it, and shrinks to nothing at
 * the ends, where the deck meets the ground, so none falls on the bridge's own approaches.
 */
function bridgeShadow(track: TrackGeometry, centre: number, half: number): Shape[] {
  const from = centre - half;
  const steps = Math.max(1, Math.ceil((2 * half) / 4));
  const edge = track.halfWidth + BORDER + RAIL;
  const shapes: Shape[] = [];
  for (let band = 0; band < BRIDGE_SHADOW.bands; band++) {
    const reach = 1 - band / BRIDGE_SHADOW.bands;
    const near: number[] = [];
    const far: number[] = [];
    for (let k = 0; k <= steps; k++) {
      const s = from + (2 * half * k) / steps;
      const sample = sampleAt(track, s);
      const lift = deckLift(s, centre, half) * reach;
      const x = sample.x + BRIDGE_SHADOW.dx * lift;
      const y = sample.y + BRIDGE_SHADOW.dy * lift;
      near.push(x + sample.nx * edge, y + sample.ny * edge);
      far.push(x - sample.nx * edge, y - sample.ny * edge);
    }
    const points = [...near];
    for (let i = far.length - 2; i >= 0; i -= 2) points.push(far[i] ?? 0, far[i + 1] ?? 0);
    shapes.push({ kind: 'polyline', points, closed: true, fill: BRIDGE_SHADOW.color });
  }
  return shapes;
}

/** The parts of `runs` on the arc-length span `from`..`to` (which may start before 0 or end past the lap). */
function runsWithin(
  track: TrackGeometry,
  runs: readonly CurveRun[],
  from: number,
  to: number,
): { from: number; to: number }[] {
  const parts: { from: number; to: number }[] = [];
  for (const run of runs) {
    // The run's copy that starts just before `from`, and the next lap's.
    const start = from - wrapS(from - run.from, track.length);
    for (const copy of [start, start + track.length]) {
      const lo = Math.max(copy, from);
      const hi = Math.min(copy + (run.to - run.from), to);
      if (hi > lo) parts.push({ from: lo, to: hi });
    }
  }
  return parts;
}

function bridgesLayer(track: TrackGeometry, kerbs: readonly CurveRun[]): Layer {
  const width = track.halfWidth * 2;
  const shapes: Shape[] = [];
  for (const crossing of track.crossings) {
    // A flat crossing is a level junction: the road layer already draws both passes on the ground.
    if (crossing.flat) continue;
    const half = bridgeHalfSpan(track, crossing.angle);
    const from = crossing.sOver - half;
    const to = crossing.sOver + half;
    const span = (offset: number) => offsetSpan(track, from, to, offset);
    shapes.push(
      ...bridgeShadow(track, crossing.sOver, half),
      {
        kind: 'polyline',
        points: span(0),
        closed: false,
        stroke: { color: COLORS.border, width: width + BORDER * 2, cap: 'butt' },
      },
      // Kerbs on the deck are drawn again over it, or the deck would hide them.
      ...runsWithin(track, kerbs, from, to).flatMap((part) =>
        kerbStripes(track, part.from, part.to),
      ),
      ...surfaceShapes(track.lanes, width, span, false, 'butt'),
    );
    // Guard rails just outside the white edge lines, so the edge lines run unbroken over the bridge.
    for (const side of [-1, 1]) {
      shapes.push({
        kind: 'polyline',
        points: span(side * (track.halfWidth + BORDER + RAIL / 2)),
        closed: false,
        stroke: { color: COLORS.rail, width: RAIL, cap: 'butt' },
      });
    }
  }
  return { name: 'bridges', shapes, static: true };
}

function tyreRow(track: TrackGeometry, run: CurveRun): Shape[] {
  const shapes: Shape[] = [];
  const offset = -run.sign * (track.halfWidth + BORDER + TYRE_R + 10);
  const clear = track.halfWidth + BORDER + TYRE_R + 4;
  let index = 0;
  for (let s = run.from - 20; s <= run.to + 20; s += TYRE_GAP * 0.9) {
    const sample = sampleAt(track, s);
    const x = sample.x + sample.nx * offset;
    const y = sample.y + sample.ny * offset;
    if (x < TYRE_R || y < TYRE_R || x > TRACK_SPACE.width - TYRE_R) continue;
    if (y > TRACK_SPACE.height - TYRE_R) continue;
    if (distanceToTrack(track, x, y) < clear) continue;
    const last = shapes.at(-1);
    if (last?.kind === 'group' && Math.hypot(last.x - x, last.y - y) < TYRE_GAP) continue;
    shapes.push({
      kind: 'group',
      x,
      y,
      angle: 0,
      children: [
        {
          kind: 'circle',
          x: 0,
          y: 0,
          r: TYRE_R,
          fill: index % 2 === 0 ? COLORS.tyre : COLORS.tyreAlt,
          shadow: SHADOWS.tyre,
        },
        { kind: 'circle', x: 0, y: 0, r: TYRE_R * 0.4, fill: COLORS.tyreHole },
      ],
    });
    index++;
  }
  return shapes;
}

function sceneryLayer(track: TrackGeometry, random: () => number): Layer {
  const shapes: Shape[] = [];
  // Tyre rows on the outside of every real bend (radius under about 450 px).
  for (const run of curveRuns(track, BEND_CURVATURE, BEND_MIN_LENGTH))
    shapes.push(...tyreRow(track, run));
  const occupied = shapes
    .filter((shape): shape is GroupShape | CircleShape => shape.kind !== 'polyline')
    .map((shape) => ({ x: shape.x, y: shape.y, r: shape.kind === 'circle' ? shape.r : TYRE_R }));

  const trees: { x: number; y: number; r: number }[] = [];
  const clear = track.halfWidth + BORDER + 22;
  for (let attempt = 0; attempt < TREES * 30 && trees.length < TREES; attempt++) {
    const r = 18 + random() * 16;
    const x = r + 8 + random() * (TRACK_SPACE.width - 2 * r - 16);
    const y = r + 8 + random() * (TRACK_SPACE.height - 2 * r - 16);
    if (distanceToTrack(track, x, y) < clear + r) continue;
    const near = (other: { x: number; y: number; r: number }, gap: number) =>
      Math.hypot(other.x - x, other.y - y) < other.r + r + gap;
    if (trees.some((tree) => near(tree, 10))) continue;
    if (occupied.some((thing) => near(thing, 4))) continue;
    trees.push({ x, y, r });
  }
  for (const tree of trees) {
    shapes.push({
      kind: 'group',
      x: tree.x,
      y: tree.y,
      angle: 0,
      children: [
        { kind: 'circle', x: 0, y: 0, r: tree.r, fill: COLORS.tree, shadow: SHADOWS.tree },
        {
          kind: 'circle',
          x: -tree.r * 0.28,
          y: -tree.r * 0.3,
          r: tree.r * 0.55,
          fill: COLORS.treeLight,
        },
      ],
    });
  }
  return { name: 'scenery', shapes, static: true };
}

const LIGHTS_W = 256;
const LIGHTS_H = 88;

/** Grass the countdown lights keep between their box and the asphalt (border included). */
const LIGHTS_MARGIN = 16;

/** Points along the edges of the lights box centred at `x`, `y`, about every 16 px, corners included. */
function lightsOutline(x: number, y: number): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  const left = x - LIGHTS_W / 2;
  const top = y - LIGHTS_H / 2;
  const across = Math.ceil(LIGHTS_W / 16);
  const down = Math.ceil(LIGHTS_H / 16);
  for (let k = 0; k <= across; k++) {
    const px = left + (LIGHTS_W * k) / across;
    points.push({ x: px, y: top }, { x: px, y: top + LIGHTS_H });
  }
  for (let k = 1; k < down; k++) {
    const py = top + (LIGHTS_H * k) / down;
    points.push({ x: left, y: py }, { x: left + LIGHTS_W, y: py });
  }
  return points;
}

/**
 * Where the countdown lights sit on free grass: a box whose every edge point keeps LIGHTS_MARGIN of grass from the
 * asphalt, nearest the upper middle of the screen. `null` when no such spot exists: the Display then shows the
 * lights in its HUD instead, so they never cover the track.
 */
export function lightsPlacement(track: TrackGeometry): { x: number; y: number } | null {
  const road = track.halfWidth + BORDER + LIGHTS_MARGIN;
  const halfDiagonal = Math.hypot(LIGHTS_W, LIGHTS_H) / 2;
  const target = { x: TRACK_SPACE.width / 2, y: TRACK_SPACE.height * 0.3 };
  let best: { x: number; y: number } | null = null;
  let bestDistance = Infinity;
  for (let y = LIGHTS_H / 2 + 12; y <= TRACK_SPACE.height - LIGHTS_H / 2 - 12; y += 12) {
    for (let x = LIGHTS_W / 2 + 12; x <= TRACK_SPACE.width - LIGHTS_W / 2 - 12; x += 16) {
      const distance = Math.hypot(x - target.x, y - target.y);
      if (distance >= bestDistance) continue;
      const centre = distanceToTrack(track, x, y);
      if (centre < road) continue;
      const free =
        centre >= road + halfDiagonal ||
        lightsOutline(x, y).every((point) => distanceToTrack(track, point.x, point.y) >= road);
      if (!free) continue;
      best = { x, y };
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Everything that depends only on the track and the room's `difficulty` (where the kerbs run): build once per
 * configuration and reuse on every frame.
 */
export function buildStaticScene(
  track: TrackGeometry,
  difficulty: number = DEFAULT_DIFFICULTY,
): StaticScene {
  const kerbs = deslotRuns(track, difficulty);
  const random = seededRandom(trackSeed(track.spec, track.lanes));
  const grass = grassLayer(track, random);
  const scenery = sceneryLayer(track, random);
  return {
    track,
    grass,
    road: roadLayer(track, kerbs),
    bridges: bridgesLayer(track, kerbs),
    scenery,
    lightsAt: lightsPlacement(track),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Dynamic layers: cars and overlays.

/** One car as the Display draws it at a moment (distances in virtual pixels). */
export interface SceneCar {
  readonly lane: number;
  /** Total distance along the centre line since "go". */
  readonly s: number;
  readonly status: CarStatus;
  readonly warn: boolean;
  /** Time since the car flew off, while `status` is `off`. */
  readonly offElapsedMs: number | null;
  /** Speed when it flew off (virtual px/s), which sets how far it flies. */
  readonly offSpeed: number;
  /** Penalty left while `off`, in ms; the car blinks just before it goes back on. */
  readonly penaltyLeftMs: number;
  /** A shield is running (GDD §13): a ring around the car. */
  readonly shielded?: boolean;
  /** A boost is running (GDD §13): a glow and a trail. */
  readonly boosted?: boolean;
}

/** A banana on its lane (GDD §13), at a total distance since "go" in virtual pixels. */
export interface SceneBanana {
  readonly lane: number;
  readonly s: number;
}

/** Countdown lights (GDD §3): red lights come on one per second, all turn green at "go". */
export interface CountdownLights {
  readonly red: number;
  readonly green: boolean;
}

export interface SceneInput {
  readonly cars: readonly SceneCar[];
  /** Animation clock in ms (wobble, blinking). */
  readonly timeMs: number;
  readonly lights: CountdownLights | null;
  readonly bananas?: readonly SceneBanana[];
}

export interface ResolvedCar {
  readonly x: number;
  readonly y: number;
  readonly heading: number;
  /** Whether the car is drawn below a bridge (it is on the under pass of a crossing). */
  readonly under: boolean;
  readonly alpha: number;
}

const easeOut = (t: number) => 1 - (1 - t) * (1 - t);

/** Signed shortest distance along the lap from `b` to `a`. */
export function arcDistance(track: TrackGeometry, a: number, b: number): number {
  return wrapS(a - b + track.length / 2, track.length) - track.length / 2;
}

/** Where a car is drawn: on its lane, wobbling when warned, or flying off along the tangent when deslotted. */
export function resolveCar(track: TrackGeometry, car: SceneCar, timeMs: number): ResolvedCar {
  const pose = poseAt(track, car.s, car.lane);
  if (car.status === 'off' && car.offElapsedMs !== null) {
    const t = Math.min(Math.max(car.offElapsedMs, 0), FLY_OFF_MS) / FLY_OFF_MS;
    const distance = Math.min(Math.max(car.offSpeed * 0.3, 40), 150) * easeOut(t);
    const turn = Math.sign(sampleAt(track, car.s).curvature) || 1;
    const margin = CAR_LENGTH;
    const x = pose.x + Math.cos(pose.heading) * distance;
    const y = pose.y + Math.sin(pose.heading) * distance;
    const blinking = car.penaltyLeftMs > 0 && car.penaltyLeftMs < 600;
    return {
      x: Math.min(Math.max(x, margin), TRACK_SPACE.width - margin),
      y: Math.min(Math.max(y, margin), TRACK_SPACE.height - margin),
      heading: pose.heading - turn * 2.4 * easeOut(t),
      under: false,
      alpha: blinking && Math.floor(car.penaltyLeftMs / 120) % 2 === 0 ? 0.35 : 1,
    };
  }
  let heading = pose.heading;
  let x = pose.x;
  let y = pose.y;
  if (car.warn && car.status === 'run') {
    const phase = (timeMs / 1000) * WOBBLE_HZ * 2 * Math.PI + car.lane;
    heading += Math.sin(phase) * 0.12;
    const jitter = Math.sin(phase * 1.7) * 1.2;
    x += -Math.sin(pose.heading) * jitter;
    y += Math.cos(pose.heading) * jitter;
  }
  return {
    x,
    y,
    heading,
    under: underBridge(track, car.s),
    alpha: car.status === 'dnf' || car.status === 'out' ? 0.45 : 1,
  };
}

/** Whether something at `s` on the track is on the under pass of a bridge, so the bridge covers it. */
function underBridge(track: TrackGeometry, s: number): boolean {
  return track.crossings.some(
    (crossing) =>
      !crossing.flat &&
      Math.abs(arcDistance(track, s, crossing.sUnder)) <
        bridgeHalfSpan(track, crossing.angle) + CAR_LENGTH / 2,
  );
}

/**
 * Banana size: its middle line follows an arc of `radius` over `span` radians, it is `thickness` wide at its widest,
 * and its stem goes on `stem` past the end.
 */
const BANANA = { radius: 20, span: 1.9, thickness: 10, stem: 6 } as const;

const smoothstep = (from: number, to: number, x: number) => {
  const t = Math.min(Math.max((x - from) / (to - from), 0), 1);
  return t * t * (3 - 2 * t);
};

/**
 * A banana (GDD §13), seen from above: a thick curved fruit lying across its lane, blunt at the stem end and narrowing
 * to a dark nub at the other, shaded along its inner curve and lit along its back.
 */
function bananaShape(track: TrackGeometry, banana: SceneBanana): Shape {
  const pose = poseAt(track, banana.s, banana.lane);
  const { radius, span, thickness, stem } = BANANA;
  // The arc's centre sits behind the fruit, so the banana bows towards the direction of travel, centred on the pose.
  const centre = (-radius * (1 + Math.cos(span / 2))) / 2;
  const steps = 16;
  /** Along the fruit, `t` from 0 (stem) to 1 (nub): the point at `side` (-1 inner edge … 1 back) of its width. */
  const at = (t: number, side: number) => {
    const angle = -span / 2 + span * t;
    const half =
      (thickness / 2) * (0.55 + 0.45 * smoothstep(0, 0.3, t)) * (1 - 0.8 * smoothstep(0.62, 1, t));
    const r = radius + side * half;
    return { x: centre + Math.cos(angle) * r, y: Math.sin(angle) * r };
  };
  /** A band of the fruit between two sides, as a closed outline. */
  const band = (from: number, to: number, start = 0, finish = 1): number[] => {
    const points: number[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const p = at(start + ((finish - start) * i) / steps, to);
      points.push(p.x, p.y);
    }
    for (let i = steps; i >= 0; i -= 1) {
      const p = at(start + ((finish - start) * i) / steps, from);
      points.push(p.x, p.y);
    }
    return points;
  };
  const line = (side: number, start: number, finish: number): number[] => {
    const points: number[] = [];
    for (let i = 0; i <= steps; i += 1) {
      const p = at(start + ((finish - start) * i) / steps, side);
      points.push(p.x, p.y);
    }
    return points;
  };
  // The stem goes on from the stem end along the curve.
  const base = at(0, 0);
  const tangent = { x: Math.sin(-span / 2), y: -Math.cos(-span / 2) };
  const nub = at(1, 0);
  return {
    kind: 'group',
    x: pose.x,
    y: pose.y,
    angle: pose.heading,
    children: [
      {
        kind: 'polyline',
        points: [base.x, base.y, base.x + tangent.x * stem, base.y + tangent.y * stem],
        closed: false,
        stroke: { color: COLORS.bananaEdge, width: 5, cap: 'round' },
      },
      {
        kind: 'polyline',
        points: [base.x, base.y, base.x + tangent.x * stem, base.y + tangent.y * stem],
        closed: false,
        stroke: { color: COLORS.bananaStem, width: 2.6, cap: 'round' },
      },
      {
        kind: 'polyline',
        points: band(-1, 1),
        closed: true,
        fill: COLORS.banana,
        stroke: { color: COLORS.bananaEdge, width: 1.4 },
        shadow: SHADOWS.car,
      },
      {
        kind: 'polyline',
        points: band(-1, -0.25, 0.04, 0.96),
        closed: true,
        fill: COLORS.bananaShade,
      },
      {
        kind: 'polyline',
        points: line(0.45, 0.15, 0.7),
        closed: false,
        stroke: { color: COLORS.bananaLight, width: 1.8, cap: 'round' },
      },
      { kind: 'circle', x: nub.x, y: nub.y, r: 1.7, fill: COLORS.bananaEdge },
    ],
  };
}

/** A running shield or boost around a car on the track; a boost also leaves a trail on its lane. */
function effectShapes(track: TrackGeometry, car: SceneCar, pose: ResolvedCar): Shape[] {
  if (car.status !== 'run') return [];
  const shapes: Shape[] = [];
  if (car.boosted) {
    shapes.push(
      {
        kind: 'polyline',
        points: offsetSpan(
          track,
          car.s - 80,
          car.s - CAR_LENGTH / 2,
          laneOffset(track.lanes, car.lane),
        ),
        closed: false,
        stroke: { color: COLORS.boostTrail, width: CAR_WIDTH * 0.7, cap: 'round' },
      },
      { kind: 'circle', x: pose.x, y: pose.y, r: CAR_LENGTH * 0.7, fill: COLORS.boostGlow },
    );
  }
  if (car.shielded) {
    shapes.push({
      kind: 'circle',
      x: pose.x,
      y: pose.y,
      r: CAR_LENGTH * 0.72,
      fill: COLORS.shieldFill,
      stroke: { color: COLORS.shieldRing, width: 3 },
    });
  }
  return shapes;
}

function carShape(lane: number, pose: ResolvedCar): Shape[] {
  const color = laneColor(lane);
  const halfL = CAR_LENGTH / 2;
  const halfW = CAR_WIDTH / 2;
  const alpha = pose.alpha;
  return [
    {
      kind: 'group',
      x: pose.x,
      y: pose.y,
      angle: pose.heading,
      alpha,
      children: [
        {
          kind: 'rect',
          x: -halfL,
          y: -halfW,
          w: CAR_LENGTH,
          h: CAR_WIDTH,
          r: 5,
          fill: color.fill,
          stroke: { color: color.outline, width: 1.5 },
          shadow: SHADOWS.car,
        },
        {
          kind: 'rect',
          x: 2,
          y: -halfW + 2.5,
          w: 6,
          h: CAR_WIDTH - 5,
          r: 2,
          fill: COLORS.windscreen,
        },
        { kind: 'circle', x: halfL - 2.5, y: -halfW + 3.5, r: 2, fill: COLORS.headlight },
        { kind: 'circle', x: halfL - 2.5, y: halfW - 3.5, r: 2, fill: COLORS.headlight },
      ],
    },
  ];
}

/** Two short skid marks trailing the rear wheels along the lane. */
function tyreMarks(track: TrackGeometry, car: SceneCar): Shape[] {
  const base = laneOffset(track.lanes, car.lane);
  return [-1, 1].map((side) => ({
    kind: 'polyline' as const,
    points: offsetSpan(
      track,
      car.s - 44,
      car.s - CAR_LENGTH / 2 + 2,
      base + side * CAR_WIDTH * 0.32,
    ),
    closed: false,
    stroke: { color: COLORS.skid, width: 2.5, cap: 'round' as const },
  }));
}

/** The skid line a flying car leaves on the grass, from where it left the slot to where it is. */
function flightMarks(track: TrackGeometry, car: SceneCar, pose: ResolvedCar): Shape {
  const start = poseAt(track, car.s, car.lane);
  return {
    kind: 'polyline',
    points: [start.x, start.y, pose.x, pose.y],
    closed: false,
    stroke: { color: COLORS.skid, width: 3, cap: 'round' },
  };
}

function lightsShapes(lights: CountdownLights, at: { x: number; y: number }): Shape[] {
  const children: Shape[] = [
    {
      kind: 'rect',
      x: -LIGHTS_W / 2,
      y: -LIGHTS_H / 2,
      w: LIGHTS_W,
      h: LIGHTS_H,
      r: 22,
      fill: COLORS.lightHousing,
    },
  ];
  for (let i = 0; i < 3; i++) {
    const fill = lights.green
      ? COLORS.lightGreen
      : i < lights.red
        ? COLORS.lightRed
        : COLORS.lightOff;
    children.push({ kind: 'circle', x: (i - 1) * 78, y: 0, r: 30, fill });
  }
  return [{ kind: 'group', x: at.x, y: at.y, angle: 0, children }];
}

/** The scene for one frame: the static layers plus cars (split at bridges) and overlays. */
export function buildScene(statics: StaticScene, input: SceneInput): Scene {
  const { track } = statics;
  const under: Shape[] = [];
  const over: Shape[] = [];
  const marksUnder: Shape[] = [];
  const marksOver: Shape[] = [];
  for (const banana of input.bananas ?? []) {
    (underBridge(track, banana.s) ? marksUnder : marksOver).push(bananaShape(track, banana));
  }
  // Leader last, so it is drawn on top.
  const cars = [...input.cars].sort((a, b) => b.s - a.s);
  for (const car of cars) {
    const pose = resolveCar(track, car, input.timeMs);
    const marks = pose.under ? marksUnder : marksOver;
    if (car.status === 'off') marks.push(flightMarks(track, car, pose));
    else if (car.warn && car.status === 'run') marks.push(...tyreMarks(track, car));
    (pose.under ? under : over).push(
      ...effectShapes(track, car, pose),
      ...carShape(car.lane, pose),
    );
  }
  return {
    width: TRACK_SPACE.width,
    height: TRACK_SPACE.height,
    background: COLORS.letterbox,
    layers: [
      statics.grass,
      statics.road,
      { name: 'carsUnder', shapes: [...marksUnder, ...under], static: false },
      statics.bridges,
      statics.scenery,
      { name: 'cars', shapes: [...marksOver, ...over], static: false },
      {
        name: 'overlays',
        shapes:
          input.lights && statics.lightsAt ? lightsShapes(input.lights, statics.lightsAt) : [],
        static: false,
      },
    ],
  };
}

/** Lights for a render tick: red lights one per second during the 3 s countdown, green for a second after "go". */
export function countdownLights(
  goTick: number | null,
  tick: number,
  ticksPerSecond: number,
): CountdownLights | null {
  if (goTick === null) return null;
  const left = goTick - tick;
  if (left > 0) {
    const seconds = Math.ceil(left / ticksPerSecond);
    return { red: Math.min(3, Math.max(0, 4 - seconds)), green: false };
  }
  return -left < ticksPerSecond ? { red: 3, green: true } : null;
}
