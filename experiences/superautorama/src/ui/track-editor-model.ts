// The track editor's model (GDD §6, "Track editor"): pure functions over the list of control points, so every
// edit can be tested without a DOM. Points are integers inside the 1600 × 900 space, in race order; the first one
// is the start/finish line. The editor only helps to fill the `track` field: the server validates it again.
import type { SuperautoramaKey } from '../catalogs.js';
import {
  CUP_ROUNDS,
  MAX_CROSSINGS,
  MAX_LANES,
  superautoramaConfigurationSchema,
  TRACK_CHOICES,
  TRACK_NAME_LENGTH,
  TRACK_PRESET_NAMES,
  TRACK_SPACE,
  type TrackChoice,
  type TrackPresetName,
} from '../contracts.js';
import {
  buildTrack,
  sampleAt,
  TRACK_LIMITS,
  traceTrack,
  validateTrack,
  type TrackCrossing,
  type TrackGeometry,
  type TrackIssue,
  type TrackIssueCode,
  type TrackPointTuple,
} from '../rules/track.js';
import { TRACK_PRESETS } from '../rules/tracks/index.js';

export type EditorPoint = readonly [x: number, y: number];

/** What the editor puts in the `track` field; `flat` only when some crossing is flat. */
export interface TrackValue {
  points: [number, number][];
  flat?: number[];
}

/** Lanes when the form's `lanes` field is empty or does not parse: the schema default. */
export const DEFAULT_LANES = superautoramaConfigurationSchema.parse({}).lanes;
export const DEFAULT_DIFFICULTY = superautoramaConfigurationSchema.parse({}).difficulty;

const clamp = (value: number, max: number): number => Math.min(max, Math.max(0, Math.round(value)));

/** A point rounded to whole virtual pixels and moved inside the space. */
export function clampPoint(x: number, y: number): EditorPoint {
  return [clamp(x, TRACK_SPACE.width), clamp(y, TRACK_SPACE.height)];
}

/**
 * The points of an untrusted field value (`{ points: [[x, y], …] }`), clamped and rounded; an empty list when the
 * value is not of that shape, has non-finite numbers or more points than a track may have.
 */
export function parseTrackValue(value: unknown): EditorPoint[] {
  if (typeof value !== 'object' || value === null) return [];
  const points: unknown = (value as { points?: unknown }).points;
  if (!Array.isArray(points) || points.length > TRACK_LIMITS.maxPoints) return [];
  const parsed: EditorPoint[] = [];
  for (const point of points as unknown[]) {
    if (!Array.isArray(point) || point.length !== 2) return [];
    const [x, y] = point as unknown[];
    if (typeof x !== 'number' || typeof y !== 'number') return [];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return [];
    parsed.push(clampPoint(x, y));
  }
  return parsed;
}

/**
 * The flat crossings of an untrusted field value (`{ flat: [index, …] }`), sorted; an empty list when the value has
 * none or they are not crossing indexes.
 */
export function parseFlat(value: unknown): number[] {
  if (typeof value !== 'object' || value === null) return [];
  const flat: unknown = (value as { flat?: unknown }).flat;
  if (!Array.isArray(flat)) return [];
  const indexes = (flat as unknown[]).filter(
    (index): index is number =>
      typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < MAX_CROSSINGS,
  );
  return [...new Set(indexes)].sort((a, b) => a - b);
}

/** The field value for the points and flat crossings: `undefined` (an empty field) when there are no points. */
export function toTrackValue(
  points: readonly EditorPoint[],
  flat: readonly number[] = [],
): TrackValue | undefined {
  if (points.length === 0) return undefined;
  return {
    points: points.map(([x, y]) => [Math.round(x), Math.round(y)]),
    ...(flat.length > 0 ? { flat: [...flat].sort((a, b) => a - b) } : {}),
  };
}

/** Switches crossing `index` between a bridge and a flat crossing. */
export function toggleFlat(flat: readonly number[], index: number): number[] {
  return flat.includes(index)
    ? flat.filter((other) => other !== index)
    : [...flat, index].sort((a, b) => a - b);
}

/** How far a crossing may move in one edit and still be taken for the same crossing. */
export const CARRY_DISTANCE = 120;

/**
 * Where the crossings of a drawing are, in order; `null` when the drawing cannot be built cheaply (a fold, a tangle,
 * too few points), so where they are is not known.
 */
export function crossingSpots(
  points: readonly EditorPoint[],
  lanes: number,
): { x: number; y: number }[] | null {
  const spec = { points: points as readonly TrackPointTuple[] };
  const codes = validateTrack(spec, lanes).map((issue) => issue.code);
  if (codes.some((code) => UNBUILDABLE.includes(code) || NO_CROSSINGS.includes(code))) return null;
  try {
    return buildTrack(spec, lanes).crossings.map(({ x, y }) => ({ x, y }));
  } catch {
    return null;
  }
}

/**
 * The flat crossings after an edit: each one the edit kept follows its crossing to its new index (the nearest
 * crossing within CARRY_DISTANCE of where it was), and one the edit took away is dropped. When either drawing's
 * crossings are not known, the indexes are kept as they are, for the checks to judge.
 */
export function carryFlat(
  flat: readonly number[],
  before: readonly { x: number; y: number }[] | null,
  after: readonly { x: number; y: number }[] | null,
): number[] {
  if (flat.length === 0 || before === null || after === null) return [...flat];
  const carried = new Set<number>();
  for (const index of flat) {
    const was = before[index];
    if (!was) continue;
    let best = -1;
    let bestDistance = CARRY_DISTANCE;
    after.forEach((spot, i) => {
      const distance = Math.hypot(spot.x - was.x, spot.y - was.y);
      if (distance <= bestDistance && !carried.has(i)) {
        best = i;
        bestDistance = distance;
      }
    });
    if (best >= 0) carried.add(best);
  }
  return [...carried].sort((a, b) => a - b);
}

/**
 * Adds a point after the last one, so the race order is always the order the points were added in (the loop closes
 * from the new last point back to point 1). Returns `null` when the track already has the most points.
 */
export function addPoint(
  points: readonly EditorPoint[],
  at: EditorPoint,
): { points: EditorPoint[]; index: number } | null {
  if (points.length >= TRACK_LIMITS.maxPoints) return null;
  return { points: [...points, clampPoint(at[0], at[1])], index: points.length };
}

/** Inserts a point between point `after` and the next one (a suggestion the researcher applied). */
export function insertPoint(
  points: readonly EditorPoint[],
  after: number,
  at: EditorPoint,
): EditorPoint[] {
  if (points.length >= TRACK_LIMITS.maxPoints || after < 0 || after >= points.length) {
    return [...points];
  }
  return [...points.slice(0, after + 1), clampPoint(at[0], at[1]), ...points.slice(after + 1)];
}

export function movePoint(
  points: readonly EditorPoint[],
  index: number,
  to: EditorPoint,
): EditorPoint[] {
  if (index < 0 || index >= points.length) return [...points];
  return points.map((point, i) => (i === index ? clampPoint(to[0], to[1]) : point));
}

/** Moves a point by `dx`, `dy` virtual pixels (arrow keys), staying inside the space. */
export function nudgePoint(
  points: readonly EditorPoint[],
  index: number,
  dx: number,
  dy: number,
): EditorPoint[] {
  const point = points[index];
  return point ? movePoint(points, index, [point[0] + dx, point[1] + dy]) : [...points];
}

export function deletePoint(points: readonly EditorPoint[], index: number): EditorPoint[] {
  return points.filter((_, i) => i !== index);
}

/** The same loop raced the other way round, from the same start/finish point. */
export function reverseDirection(points: readonly EditorPoint[]): EditorPoint[] {
  const [first, ...rest] = points;
  return first ? [first, ...rest.reverse()] : [];
}

/** How far beyond the corner of a crossing's square its button sits, in virtual px. */
export const CROSSING_MARK_GAP = 50;

/**
 * Where the editor puts a crossing's button: on the grass between the two passes, just beyond a corner of the square
 * where they overlap, so it never sits on the track's centre line, where the points are. Of the four corners it takes
 * the highest one whose spot is inside the space.
 */
export function crossingMarkSpot(track: TrackGeometry, crossing: TrackCrossing): EditorPoint {
  const tangent = (s: number) => {
    const sample = sampleAt(track, s);
    return { x: sample.ny, y: -sample.nx };
  };
  const a = tangent(crossing.sUnder);
  const b = tangent(crossing.sOver);
  const k = track.halfWidth / Math.max(Math.sin(crossing.angle), 0.2);
  const spots = [1, -1].flatMap((i) =>
    [1, -1].map((j) => {
      const dx = a.x * i + b.x * j;
      const dy = a.y * i + b.y * j;
      const length = Math.hypot(dx, dy) || 1;
      const reach = k * length + CROSSING_MARK_GAP;
      return { x: crossing.x + (dx / length) * reach, y: crossing.y + (dy / length) * reach };
    }),
  );
  const inside = spots.filter(
    ({ x, y }) => x >= 0 && y >= 0 && x <= TRACK_SPACE.width && y <= TRACK_SPACE.height,
  );
  const [best] = (inside.length > 0 ? inside : spots).sort((p, q) => p.y - q.y);
  return clampPoint(best?.x ?? crossing.x, best?.y ?? crossing.y);
}

/** A copy of a built-in track's points, to start from. */
export function presetPoints(name: TrackPresetName): EditorPoint[] {
  return TRACK_PRESETS[name].points.map(([x, y]) => clampPoint(x, y));
}

/** A built-in track's flat crossings. */
export function presetFlat(name: TrackPresetName): number[] {
  return [...(TRACK_PRESETS[name].flat ?? [])];
}

/**
 * The virtual point under a pointer, for a surface at `rect` that shows the space letterboxed (scaled to fit and
 * centred), clamped to the space. `null` while the surface has no size.
 */
export function screenToSpace(
  clientX: number,
  clientY: number,
  rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  },
): EditorPoint | null {
  if (!(rect.width > 0) || !(rect.height > 0)) return null;
  const scale = Math.min(rect.width / TRACK_SPACE.width, rect.height / TRACK_SPACE.height);
  const offsetX = (rect.width - TRACK_SPACE.width * scale) / 2;
  const offsetY = (rect.height - TRACK_SPACE.height * scale) / 2;
  return clampPoint(
    (clientX - rect.left - offsetX) / scale,
    (clientY - rect.top - offsetY) / scale,
  );
}

/** The `lanes` field of the form, or the default when it is empty or out of range. */
export function lanesOf(values: Readonly<Record<string, unknown>>): number {
  const lanes = values.lanes;
  return typeof lanes === 'number' && Number.isInteger(lanes) && lanes >= 1 && lanes <= MAX_LANES
    ? lanes
    : DEFAULT_LANES;
}

/** The `difficulty` field of the form, or the default when it is empty or out of range. */
export function difficultyOf(values: Readonly<Record<string, unknown>>): number {
  const parsed = superautoramaConfigurationSchema.shape.difficulty.safeParse(values.difficulty);
  return parsed.success ? parsed.data : DEFAULT_DIFFICULTY;
}

/** Track when the form's field is empty: the schema default. */
export const DEFAULT_TRACK_CHOICE = superautoramaConfigurationSchema.parse({}).trackPreset;

/** What the form's Track field selects: a preset, `custom` or `cup`; the default when it is empty or unknown. */
export function trackChoiceOf(values: Readonly<Record<string, unknown>>): TrackChoice {
  const choice = values.trackPreset;
  return typeof choice === 'string' && (TRACK_CHOICES as readonly string[]).includes(choice)
    ? (choice as TrackChoice)
    : DEFAULT_TRACK_CHOICE;
}

/** A round of a cup in the cup editor (GDD §14): a preset, or a drawn track with its name. */
export type EditorRound =
  | { readonly kind: 'preset'; readonly preset: TrackPresetName }
  | {
      readonly kind: 'drawn';
      readonly name: string;
      readonly points: readonly EditorPoint[];
      readonly flat: readonly number[];
    };

/** What the cup editor puts in the `cup` field. */
export interface CupValue {
  rounds: (
    { preset: TrackPresetName } | { name: string; points: [number, number][]; flat?: number[] }
  )[];
}

/**
 * The rounds of an untrusted `cup` field value, at most `CUP_ROUNDS.max`; a round that is not a known preset or a
 * named list of points is left out. Names are cut to the longest allowed.
 */
export function parseCupValue(value: unknown): EditorRound[] {
  if (typeof value !== 'object' || value === null) return [];
  const rounds: unknown = (value as { rounds?: unknown }).rounds;
  if (!Array.isArray(rounds)) return [];
  const parsed: EditorRound[] = [];
  for (const round of (rounds as unknown[]).slice(0, CUP_ROUNDS.max)) {
    if (typeof round !== 'object' || round === null) continue;
    const { preset, name } = round as { preset?: unknown; name?: unknown };
    if (typeof preset === 'string' && (TRACK_PRESET_NAMES as readonly string[]).includes(preset)) {
      parsed.push({ kind: 'preset', preset: preset as TrackPresetName });
    } else if (typeof name === 'string') {
      parsed.push({
        kind: 'drawn',
        name: name.slice(0, TRACK_NAME_LENGTH.max),
        points: parseTrackValue(round),
        flat: parseFlat(round),
      });
    }
  }
  return parsed;
}

/** The field value for the rounds: `undefined` (an empty field) when there are none. */
export function toCupValue(rounds: readonly EditorRound[]): CupValue | undefined {
  if (rounds.length === 0) return undefined;
  return {
    rounds: rounds.map((round) =>
      round.kind === 'preset'
        ? { preset: round.preset }
        : {
            name: round.name.trim(),
            points: round.points.map(([x, y]): [number, number] => [Math.round(x), Math.round(y)]),
            ...(round.flat.length > 0 ? { flat: [...round.flat] } : {}),
          },
    ),
  };
}

/** Issues after which building the full geometry would be slow (folds, tangles) or meaningless. */
const UNBUILDABLE: readonly TrackIssueCode[] = ['POINT_COUNT', 'NOT_FINITE', 'TOO_LONG'];
const NO_CROSSINGS: readonly TrackIssueCode[] = ['TOO_TIGHT', 'TOO_MANY_CROSSINGS'];

/**
 * The geometry to preview for points and flat crossings that `validateTrack` judged with `issues`: the full track
 * (with bridges and flat crossings) when it is cheap to build, the track without crossings when it folds or tangles,
 * and `null` when there is nothing to build (too few points) or it would be too long to sample while dragging.
 */
export function previewGeometry(
  points: readonly EditorPoint[],
  flat: readonly number[],
  lanes: number,
  issues: readonly TrackIssue[],
): TrackGeometry | null {
  const codes = issues.map((issue) => issue.code);
  if (codes.some((code) => UNBUILDABLE.includes(code))) return null;
  const spec = { points: points as readonly TrackPointTuple[], flat };
  try {
    return codes.some((code) => NO_CROSSINGS.includes(code))
      ? traceTrack(spec, lanes)
      : buildTrack(spec, lanes);
  } catch {
    return null;
  }
}

/** Catalog key of each issue; the issue's `params` fill it. */
export const ISSUE_KEYS: Readonly<Record<TrackIssueCode, SuperautoramaKey>> = {
  POINT_COUNT: 'superautorama.editor.issue.pointCount',
  NOT_FINITE: 'superautorama.editor.issue.notFinite',
  TOO_LONG: 'superautorama.editor.issue.tooLong',
  TOO_SHORT: 'superautorama.editor.issue.tooShort',
  OUT_OF_BOUNDS: 'superautorama.editor.issue.outOfBounds',
  TOO_TIGHT: 'superautorama.editor.issue.tooTight',
  TOO_MANY_CROSSINGS: 'superautorama.editor.issue.tooManyCrossings',
  CROSSING_ANGLE: 'superautorama.editor.issue.crossingAngle',
  CROSSING_IN_CURVE: 'superautorama.editor.issue.crossingInCurve',
  CROSSING_NEAR_START: 'superautorama.editor.issue.crossingNearStart',
  FLAT_MISSING: 'superautorama.editor.issue.flatMissing',
  OVERLAP: 'superautorama.editor.issue.overlap',
};

/** The catalog message for an issue, with its parameters. */
export function issueMessage(issue: TrackIssue): {
  key: SuperautoramaKey;
  params: Readonly<Record<string, number>>;
} {
  return { key: ISSUE_KEYS[issue.code], params: issue.params };
}
