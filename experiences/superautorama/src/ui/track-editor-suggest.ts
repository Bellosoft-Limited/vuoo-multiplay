// Fix suggestions of the track editor (GDD §6, "Track editor"): when the drawn track is invalid, a few changes that
// make it valid together: points moved, added between two neighbours or removed, at most `MAX_CHANGES` of them. The
// search is greedy: each round tries single changes near the problems, nearest first, and keeps the one that lowers
// `trackViolation` the most (in favour of fewer changes, then shorter moves), until the track passes `validateTrack`. Pure: a
// generator that checks one candidate per step, so the editor can run it in slices between frames and drop it when
// the drawing changes. A suggestion is only a hint the researcher may apply; the server validates the track again.
import { TRACK_SPACE } from '../contracts.js';
import {
  TRACK_LIMITS,
  traceTrack,
  trackViolation,
  validateTrack,
  type TrackIssue,
  type TrackIssueCode,
} from '../rules/track.js';
import {
  clampPoint,
  deletePoint,
  insertPoint,
  movePoint,
  type EditorPoint,
} from './track-editor-model.js';

/** One change of a suggestion. Indexes are those of the drawing before the suggestion, except for `add`. */
export type TrackChange =
  | {
      readonly kind: 'move';
      readonly index: number;
      readonly from: EditorPoint;
      readonly to: EditorPoint;
    }
  /** `index`: where the new point is in the suggested drawing. */
  | { readonly kind: 'add'; readonly index: number; readonly at: EditorPoint }
  | { readonly kind: 'remove'; readonly index: number; readonly at: EditorPoint };

/**
 * A set of changes and the drawing they lead to. `complete`: the track is valid after them; otherwise they bring it
 * closer to valid, and applying them leads to the next suggestion.
 */
export interface TrackSuggestion {
  readonly points: readonly EditorPoint[];
  readonly changes: readonly TrackChange[];
  readonly complete: boolean;
}

/** The most points one suggestion moves, adds or removes. */
export const MAX_CHANGES = 10;
/** Upper bound on the candidates checked for one drawing. */
export const MAX_CANDIDATES = 2500;

/** Distances tried, in virtual pixels, nearest first. */
const RADII = [12, 30, 60, 100, 160, 240] as const;
/** Directions tried around a point at each distance. */
const DIRECTIONS = 8;
/** Fewer distances when the problem has no place, so every point is a candidate. */
const RADII_EVERYWHERE = [40, 100, 200] as const;
/** From this distance on, removing a point near the problem is tried as well: a bigger change than a short move. */
const REMOVE_FROM_RADIUS = 60;
/** Points looked at around each marked place. */
const NEAREST_PER_PLACE = 3;
/**
 * What a change costs against the violation it removes: per virtual pixel a point moves, and per point it changes
 * that the suggestion did not change yet. Of two fixes, the one with fewer changes wins, then the shorter.
 */
const DISTANCE_COST = 0.05;
const CHANGE_COST = 10;
/** A round stops at the first distance ring with a change that lowers the violation by this share: no larger ones. */
const GOOD_PROGRESS = 0.25;

/** How far a rounded-off corner point moves towards the middle of its neighbours. */
const SMOOTHING = [0.25, 0.5] as const;
/** Where a cut corner's two points go, as a share of the way to each neighbour. */
const CORNER_CUT = 0.3;
/** Extra room left when fitting the track into the space, so rounding the points to whole pixels cannot undo it. */
const FIT_MARGIN = 2;

/** Problems no change can meaningfully fix: too few points (the researcher is still drawing). */
const NOT_SUGGESTED: readonly TrackIssueCode[] = ['POINT_COUNT', 'NOT_FINITE'];

/** A drawing during the search, with the index each point had in the original drawing (`null`: added). */
interface Draft {
  readonly points: readonly EditorPoint[];
  readonly origin: readonly (number | null)[];
}

/**
 * The changes from the original drawing to `draft`, as few as describe it: between two points that stay, a point
 * removed and one added in its stead are one move.
 */
function changesOf(original: readonly EditorPoint[], draft: Draft): TrackChange[] {
  const changes: TrackChange[] = [];
  const n = draft.points.length;
  // The original indexes kept, in order; the gaps between them hold the points added and removed.
  const kept = draft.origin.flatMap((from, index) => (from === null ? [] : [{ from, index }]));
  const gaps =
    kept.length === 0
      ? [{ removed: original.map((_, i) => i), added: draft.points.map((_, i) => i) }]
      : kept.map((start, k) => {
          const end = kept[(k + 1) % kept.length] ?? start;
          const removed: number[] = [];
          for (
            let i = (start.from + 1) % original.length;
            i !== end.from;
            i = (i + 1) % original.length
          ) {
            removed.push(i);
          }
          const added: number[] = [];
          for (let i = (start.index + 1) % n; i !== end.index; i = (i + 1) % n) added.push(i);
          return { removed, added };
        });
  for (const { from, index } of kept) {
    const before = original[from];
    const point = draft.points[index];
    if (before && point && (before[0] !== point[0] || before[1] !== point[1])) {
      changes.push({ kind: 'move', index: from, from: before, to: point });
    }
  }
  for (const { removed, added } of gaps) {
    removed.forEach((from, k) => {
      const at = original[from];
      const to = added[k] === undefined ? undefined : draft.points[added[k]];
      if (!at) return;
      changes.push(
        to ? { kind: 'move', index: from, from: at, to } : { kind: 'remove', index: from, at },
      );
    });
    added.slice(removed.length).forEach((index) => {
      const at = draft.points[index];
      if (at) changes.push({ kind: 'add', index, at });
    });
  }
  return changes;
}

/** The drawing to show after a suggestion is applied, and the point to select: the one changed, if only one was. */
export function applySuggestion(suggestion: TrackSuggestion): {
  points: EditorPoint[];
  index: number | null;
} {
  const only = suggestion.changes.length === 1 ? suggestion.changes[0] : undefined;
  return {
    points: [...suggestion.points],
    index: only && only.kind !== 'remove' ? only.index : null,
  };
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
 * A single change to try on a draft, how far it moves things (for `DISTANCE_COST`), the distance ring it is in and
 * that ring's radius (0 for ring 0): no change of a later ring moves a point less.
 */
interface Candidate {
  readonly draft: Draft;
  readonly distance: number;
  readonly ring: number;
  readonly radius: number;
}

/**
 * The drawing moved (and, only if it does not fit, scaled down) so the whole track keeps its distance from the edges,
 * or `null` when it already does. Exact for the spline, which follows its points through any such change.
 */
function fitted(points: readonly EditorPoint[], lanes: number): EditorPoint[] | null {
  const { samples, halfWidth } = traceTrack({ points }, lanes);
  const room = halfWidth + TRACK_LIMITS.boundsMargin + FIT_MARGIN;
  const xs = samples.map((p) => p.x);
  const ys = samples.map((p) => p.y);
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys),
  ];
  const scale = Math.min(
    1,
    (TRACK_SPACE.width - 2 * room) / (maxX - minX),
    (TRACK_SPACE.height - 2 * room) / (maxY - minY),
  );
  if (!(scale > 0)) return null;
  const centre = (low: number, high: number, size: number): number => {
    const half = ((high - low) / 2) * scale;
    return Math.min(Math.max((low + high) / 2, room + half), size - room - half);
  };
  const cx = centre(minX, maxX, TRACK_SPACE.width);
  const cy = centre(minY, maxY, TRACK_SPACE.height);
  if (scale === 1 && cx === (minX + maxX) / 2 && cy === (minY + maxY) / 2) return null;
  return points.map(([x, y]) =>
    clampPoint(cx + (x - (minX + maxX) / 2) * scale, cy + (y - (minY + maxY) / 2) * scale),
  );
}

/**
 * The single changes tried in one round, nearest first. Ring 0 holds the changes shaped after the problems: the
 * whole drawing fitted into the space, a corner rounded off or cut in two. The rings after it move a point by one of
 * `RADII` in every direction, add a point beside a side or remove one.
 */
function* candidates(
  draft: Draft,
  lanes: number,
  issues: readonly TrackIssue[],
): Generator<Candidate> {
  const { points, origin } = draft;
  const n = points.length;
  const largest = (moved: readonly EditorPoint[]): number =>
    Math.max(
      ...moved.map((p, i) =>
        Math.hypot(p[0] - (points[i]?.[0] ?? 0), p[1] - (points[i]?.[1] ?? 0)),
      ),
    );

  if (issues.some((issue) => issue.code === 'OUT_OF_BOUNDS')) {
    const fit = fitted(points, lanes);
    if (fit) yield { draft: { points: fit, origin }, distance: largest(fit), ring: 0, radius: 0 };
  }

  const focus = focusPoints(points, issues);
  const indexes = focus ?? points.map((_, index) => index);
  const radii = focus ? RADII : RADII_EVERYWHERE;
  // Sides next to the focus points: from the previous point to it and from it to the next.
  const sides = [...new Set(indexes.flatMap((index) => [(index - 1 + n) % n, index]))];
  const canAdd = n < TRACK_LIMITS.maxPoints;
  const canRemove = n > TRACK_LIMITS.minPoints;
  let removed = false;

  if (focus && issues.some((issue) => issue.code === 'TOO_TIGHT')) {
    for (const index of focus) {
      const point = points[index];
      const before = points[(index - 1 + n) % n];
      const after = points[(index + 1) % n];
      if (!point || !before || !after) continue;
      for (const share of SMOOTHING) {
        const to = clampPoint(
          point[0] + ((before[0] + after[0]) / 2 - point[0]) * share,
          point[1] + ((before[1] + after[1]) / 2 - point[1]) * share,
        );
        const moved = movePoint(points, index, to);
        yield { draft: { points: moved, origin }, distance: largest(moved), ring: 0, radius: 0 };
      }
      if (!canAdd) continue;
      const toward = (other: EditorPoint): EditorPoint =>
        clampPoint(
          point[0] + (other[0] - point[0]) * CORNER_CUT,
          point[1] + (other[1] - point[1]) * CORNER_CUT,
        );
      const first = toward(before);
      yield {
        draft: {
          points: insertPoint(movePoint(points, index, first), index, toward(after)),
          origin: [...origin.slice(0, index + 1), null, ...origin.slice(index + 1)],
        },
        distance: Math.hypot(first[0] - point[0], first[1] - point[1]),
        ring: 0,
        radius: 0,
      };
    }
  }

  for (const [step, radius] of radii.entries()) {
    const ring = step + 1;
    for (const index of indexes) {
      const point = points[index];
      if (!point) continue;
      for (let k = 0; k < DIRECTIONS; k++) {
        const angle = (k / DIRECTIONS) * Math.PI * 2;
        const to = clampPoint(
          point[0] + Math.cos(angle) * radius,
          point[1] + Math.sin(angle) * radius,
        );
        if (to[0] === point[0] && to[1] === point[1]) continue;
        yield {
          draft: { points: movePoint(points, index, to), origin },
          distance: Math.hypot(to[0] - point[0], to[1] - point[1]),
          ring,
          radius,
        };
      }
    }
    if (canAdd) {
      for (const after of sides) {
        const a = points[after];
        const b = points[(after + 1) % n];
        if (!a || !b) continue;
        const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (length === 0) continue;
        const nx = -(b[1] - a[1]) / length;
        const ny = (b[0] - a[0]) / length;
        for (const side of [1, -1]) {
          const at = clampPoint(
            (a[0] + b[0]) / 2 + nx * radius * side,
            (a[1] + b[1]) / 2 + ny * radius * side,
          );
          yield {
            draft: {
              points: insertPoint(points, after, at),
              origin: [...origin.slice(0, after + 1), null, ...origin.slice(after + 1)],
            },
            distance: radius,
            ring,
            radius,
          };
        }
      }
    }
    if (canRemove && !removed && radius >= REMOVE_FROM_RADIUS) {
      removed = true;
      for (const index of indexes) {
        yield {
          draft: {
            points: deletePoint(points, index),
            origin: origin.filter((_, i) => i !== index),
          },
          distance: REMOVE_FROM_RADIUS,
          ring,
          radius,
        };
      }
    }
  }
}

/**
 * Searches for a suggestion for `points` (judged with `issues`) at `lanes`. Each `next()` checks at most one candidate.
 * The result makes the track valid with at most `MAX_CHANGES` changes; else it is the closest to valid the search
 * reached (`complete: false`); else `null` when no change improves the track.
 */
export function* searchSuggestion(
  points: readonly EditorPoint[],
  lanes: number,
  issues: readonly TrackIssue[],
): Generator<void, TrackSuggestion | null, void> {
  if (issues.length === 0 || issues.some((issue) => NOT_SUGGESTED.includes(issue.code)))
    return null;
  let draft: Draft = { points, origin: points.map((_, index) => index) };
  let violation = trackViolation({ points }, lanes);
  let roundIssues = issues;
  let checked = 0;

  const result = (complete: boolean): TrackSuggestion | null => {
    const changes = changesOf(points, draft);
    return changes.length === 0 ? null : { points: draft.points, changes, complete };
  };

  for (;;) {
    const changed = changesOf(points, draft).length;
    let best: { draft: Draft; violation: number; cost: number; ring: number } | null = null;
    let fix: { draft: Draft; cost: number } | null = null;
    for (const candidate of candidates(draft, lanes, roundIssues)) {
      // Once a fix is found, only a change that could cost less than it is still worth checking.
      const least = CHANGE_COST + candidate.radius * DISTANCE_COST;
      if (fix && least >= fix.cost) break;
      if (
        !fix &&
        best &&
        candidate.ring > best.ring &&
        best.violation <= violation * (1 - GOOD_PROGRESS)
      ) {
        break;
      }
      const count = changesOf(points, candidate.draft).length;
      if (count > MAX_CHANGES) continue;
      if (++checked > MAX_CANDIDATES) break;
      const found = trackViolation({ points: candidate.draft.points }, lanes);
      yield;
      if (found >= violation) continue;
      const cost =
        found + candidate.distance * DISTANCE_COST + Math.max(0, count - changed) * CHANGE_COST;
      if (found === 0 && validateTrack({ points: candidate.draft.points }, lanes).length === 0) {
        if (!fix || cost < fix.cost) fix = { draft: candidate.draft, cost };
      } else if (!best || cost < best.cost) {
        best = { draft: candidate.draft, violation: found, cost, ring: candidate.ring };
      }
    }
    if (fix) {
      draft = fix.draft;
      return result(true);
    }
    if (!best) return result(false);
    draft = best.draft;
    violation = best.violation;
    if (checked > MAX_CANDIDATES) return result(false);
    roundIssues = validateTrack({ points: draft.points }, lanes);
    if (roundIssues.length === 0) return result(true);
  }
}
