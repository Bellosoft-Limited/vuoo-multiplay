// Fix suggestions of the track editor (GDD §6, "Track editor"): when the drawn track is invalid, the smallest single
// change that makes it valid, either moving one point or adding one between two neighbours. Pure: a generator that
// tries one candidate per step, so the editor can run it in slices between frames and drop it when the drawing
// changes. A suggestion is only a hint the researcher may apply; the server validates the track again.
import {
  TRACK_ISSUE_CODES,
  TRACK_LIMITS,
  validateTrack,
  type TrackIssue,
  type TrackIssueCode,
} from '../rules/track.js';
import { clampPoint, insertPoint, movePoint, type EditorPoint } from './track-editor-model.js';

/**
 * A change to the drawing. `complete`: the track is valid after it; otherwise it is a step towards a valid track
 * (see `standing`), and applying it leads to the next suggestion.
 */
export type TrackSuggestion =
  | {
      readonly kind: 'move';
      readonly index: number;
      readonly to: EditorPoint;
      readonly complete: boolean;
    }
  | {
      readonly kind: 'add';
      readonly after: number;
      readonly at: EditorPoint;
      readonly complete: boolean;
    };

/** Distances tried, in virtual pixels, nearest first: the first valid candidate is the smallest change. */
const RADII = [12, 24, 40, 60, 85, 115, 150, 200, 260] as const;
/** Directions tried around a point at each distance. */
const DIRECTIONS = 16;
/** Fewer distances and directions when the problem has no place, so every point is a candidate. */
const RADII_EVERYWHERE = [40, 85, 150, 260] as const;
const DIRECTIONS_EVERYWHERE = 8;
/** Where along a side a new point is tried, from its middle out. */
const SIDE_SPOTS = [0.5, 0.25, 0.75] as const;
/** Points looked at around each marked place. */
const NEAREST_PER_PLACE = 3;
/** Upper bound on the candidates checked for one drawing. */
export const MAX_CANDIDATES = 4000;

/** Problems a single change cannot meaningfully fix: too few points (the researcher is still drawing). */
const NOT_SUGGESTED: readonly TrackIssueCode[] = ['POINT_COUNT', 'NOT_FINITE'];

const order = (code: TrackIssueCode): number => TRACK_ISSUE_CODES.indexOf(code);

/** How far an issue is from passing, in its own unit, when its parameters say so; 0 when they do not. */
function shortfall(issue: TrackIssue): number {
  switch (issue.code) {
    case 'TOO_LONG':
      return issue.params.length - issue.params.max;
    case 'TOO_SHORT':
      return issue.params.min - issue.params.length;
    case 'TOO_TIGHT':
      return issue.params.min - issue.params.radius;
    case 'CROSSING_ANGLE':
      return issue.params.min - issue.params.angle;
    case 'OVERLAP':
      return issue.params.min - issue.params.distance;
    // Their parameters do not say how far off the track is.
    case 'POINT_COUNT':
    case 'NOT_FINITE':
    case 'OUT_OF_BOUNDS':
    case 'TOO_MANY_CROSSINGS':
    case 'CROSSING_IN_CURVE':
    case 'CROSSING_NEAR_START':
      return 0;
  }
}

/**
 * How close a drawing is to valid, compared lexicographically (higher is closer): how far validation gets (the
 * rules are checked in `TRACK_ISSUE_CODES` order), then how far the first failing rule is from passing, then how
 * many rules fail.
 */
export function standing(issues: readonly TrackIssue[]): readonly [number, number, number] {
  if (issues.length === 0) return [Infinity, 0, 0];
  const first = issues.reduce((a, b) => (order(b.code) < order(a.code) ? b : a));
  return [order(first.code), -shortfall(first), -issues.length];
}

function closer(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

/** The drawing after a suggestion is applied, and the point to select: the one moved or added. */
export function applySuggestion(
  points: readonly EditorPoint[],
  suggestion: TrackSuggestion,
): { points: EditorPoint[]; index: number } {
  return suggestion.kind === 'move'
    ? { points: movePoint(points, suggestion.index, suggestion.to), index: suggestion.index }
    : { points: insertPoint(points, suggestion.after, suggestion.at), index: suggestion.after + 1 };
}

/** The points nearest to the places of the issues, or every point when no issue has a place. */
function focusPoints(
  points: readonly EditorPoint[],
  issues: readonly TrackIssue[],
): number[] | null {
  const places = issues.flatMap((issue) => issue.places);
  if (places.length === 0) return null;
  const focus = new Set<number>();
  for (const place of places) {
    points
      .map((point, index) => ({
        index,
        distance: Math.hypot(point[0] - place.x, point[1] - place.y),
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, NEAREST_PER_PLACE)
      .forEach(({ index }) => focus.add(index));
  }
  return [...focus];
}

/**
 * Searches for a suggestion for `points` (judged with `issues`) at `lanes`. Each `next()` checks at most one candidate;
 * the result is the first candidate (smallest change) that makes the track valid, else the one that brings the
 * track closest to valid (`standing`), else `null` when no single change improves it.
 */
export function* searchSuggestion(
  points: readonly EditorPoint[],
  lanes: number,
  issues: readonly TrackIssue[],
): Generator<void, TrackSuggestion | null, void> {
  if (issues.length === 0 || issues.some((issue) => NOT_SUGGESTED.includes(issue.code)))
    return null;
  const focus = focusPoints(points, issues);
  const indexes = focus ?? points.map((_, index) => index);
  const radii = focus ? RADII : RADII_EVERYWHERE;
  const directions = focus ? DIRECTIONS : DIRECTIONS_EVERYWHERE;
  // Sides next to the focus points: from the previous point to it and from it to the next.
  const sides = [
    ...new Set(indexes.flatMap((index) => [(index - 1 + points.length) % points.length, index])),
  ];
  const canAdd = points.length < TRACK_LIMITS.maxPoints;

  const tried = new Set<string>();
  let checked = 0;
  let partial: TrackSuggestion | null = null;
  let best = standing(issues);

  /** Checks one candidate: 'valid', 'closer' (the closest to valid so far) or `null`. */
  function judge(candidate: readonly EditorPoint[]): 'valid' | 'closer' | null {
    const found = validateTrack({ points: candidate }, lanes);
    if (found.length === 0) return 'valid';
    const rank = standing(found);
    if (!closer(rank, best)) return null;
    best = rank;
    return 'closer';
  }

  for (const radius of radii) {
    // Moving one of the focus points by `radius`.
    for (const index of indexes) {
      const point = points[index];
      if (!point) continue;
      for (let k = 0; k < directions; k++) {
        const angle = (k / directions) * Math.PI * 2;
        const to = clampPoint(
          point[0] + Math.cos(angle) * radius,
          point[1] + Math.sin(angle) * radius,
        );
        const key = `m${String(index)}:${String(to[0])},${String(to[1])}`;
        if (tried.has(key) || (to[0] === point[0] && to[1] === point[1])) continue;
        tried.add(key);
        if (++checked > MAX_CANDIDATES) return partial;
        const verdict = judge(movePoint(points, index, to));
        yield;
        if (verdict === 'valid') return { kind: 'move', index, to, complete: true };
        if (verdict === 'closer') partial = { kind: 'move', index, to, complete: false };
      }
    }
    // Adding a point on a side next to a focus point, pushed `radius` off it on either side.
    if (!canAdd) continue;
    for (const after of sides) {
      const a = points[after];
      const b = points[(after + 1) % points.length];
      if (!a || !b) continue;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (length === 0) continue;
      const nx = -(b[1] - a[1]) / length;
      const ny = (b[0] - a[0]) / length;
      for (const spot of SIDE_SPOTS) {
        for (const side of [1, -1]) {
          const at = clampPoint(
            a[0] + (b[0] - a[0]) * spot + nx * radius * side,
            a[1] + (b[1] - a[1]) * spot + ny * radius * side,
          );
          const key = `a${String(after)}:${String(at[0])},${String(at[1])}`;
          if (tried.has(key)) continue;
          tried.add(key);
          if (++checked > MAX_CANDIDATES) return partial;
          const verdict = judge(insertPoint(points, after, at));
          yield;
          if (verdict === 'valid') return { kind: 'add', after, at, complete: true };
          if (verdict === 'closer') partial = { kind: 'add', after, at, complete: false };
        }
      }
    }
  }
  return partial;
}
