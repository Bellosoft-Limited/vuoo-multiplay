// The panel (GDD §6): hole centres in the 1000 × 1200 space (`y` up from the bottom), one radius for every hole, the
// targets in the order they light up, and the obstacles (bombs, barriers and moving holes), which a match plays only
// with `obstacles` on. Pure: `validatePanel` is the geometry check the configuration runs at room creation; each
// issue carries a stable code, an English diagnostic for developers and the places it concerns (for the editor).
import { PANEL_SPACE } from '../contracts.js';
import { BAR_MAX } from './physics.js';

export type HoleTuple = readonly [x: number, y: number];
/** A vertical barrier: its `x`, and the heights of its bottom and top ends. */
export type BarrierTuple = readonly [x: number, bottom: number, top: number];
/** A moving hole: its height, and the left and right ends of the track it slides along. */
export type MoverTuple = readonly [y: number, left: number, right: number];

export interface PanelSpec {
  /** A custom panel's name, shown in the room's panel list and on the big screen; presets have none. */
  name?: string | undefined;
  holeRadius: number;
  holes: readonly HoleTuple[];
  /** Indices into `holes`, in the order they light up. */
  targets: readonly number[];
  /** Holes that take the ball and a point (GDD §6, "Obstacles"); `holeRadius` as every hole. */
  bombs?: readonly HoleTuple[] | undefined;
  /** Vertical barriers the ball bounces off. */
  barriers?: readonly BarrierTuple[] | undefined;
  /** Traps that slide back and forth along a horizontal track; `holeRadius` as every hole. */
  movers?: readonly MoverTuple[] | undefined;
}

/** The limits `validatePanel` applies (GDD §6, "Validation"). Distances in virtual pixels. */
export const PANEL_LIMITS = {
  minHoles: 1,
  maxHoles: 60,
  /** Larger than the ball, so it can fall in. */
  minHoleRadius: 24,
  maxHoleRadius: 50,
  minTargets: 1,
  maxTargets: 30,
  maxBombs: 20,
  maxBarriers: 12,
  maxMovers: 6,
  /** No hole reaches below this height: a ball after a loss appears there. */
  bottomBand: 240,
  /** Least distance between the edges of two holes (bombs and moving holes included). */
  holeGap: 20,
  /** Shortest and longest barrier. */
  minBarrierLength: 60,
  maxBarrierLength: 480,
  /** A barrier is at least this far from the panel's sides, so the ball fits between them. */
  barrierMargin: 80,
  /** Least distance between a barrier and the edge of a hole, so a ball fits between them. */
  barrierClearance: 50,
  /** Least distance between two barriers. */
  barrierGap: 60,
  /** Shortest track of a moving hole. */
  minMoverTravel: 120,
} as const;

export const PANEL_ISSUE_CODES = [
  'HOLE_COUNT',
  'HOLE_RADIUS',
  'TARGET_COUNT',
  'OBSTACLE_COUNT',
  'TARGET_UNKNOWN',
  'TARGET_REPEATED',
  'OUT_OF_BOUNDS',
  'UNREACHABLE',
  'IN_BOTTOM_BAND',
  'BARRIER_LENGTH',
  'MOVER_TRAVEL',
  'OVERLAP',
] as const;
export type PanelIssueCode = (typeof PANEL_ISSUE_CODES)[number];

export interface PanelPoint {
  readonly x: number;
  readonly y: number;
}

export interface PanelIssue {
  readonly code: PanelIssueCode;
  /** English diagnostic for developers and tests; the server answers an invalid configuration with the field only. */
  readonly message: string;
  /** Where the issue is, in panel space; empty for a count or the radius. */
  readonly places: readonly PanelPoint[];
}

/** The panel without bombs, barriers and moving holes. */
export function withoutObstacles(panel: PanelSpec): PanelSpec {
  return { holeRadius: panel.holeRadius, holes: panel.holes, targets: panel.targets };
}

/** The panel a match plays on: with its obstacles only when the room turns them on (GDD §9). */
export function playedPanel(panel: PanelSpec, obstacles: boolean): PanelSpec {
  return obstacles ? panel : withoutObstacles(panel);
}

/** Whether the panel has any obstacle. */
export function hasObstacles(panel: PanelSpec): boolean {
  return (
    (panel.bombs?.length ?? 0) + (panel.barriers?.length ?? 0) + (panel.movers?.length ?? 0) > 0
  );
}

const issue = (
  code: PanelIssueCode,
  message: string,
  places: readonly PanelPoint[] = [],
): PanelIssue => ({ code, message, places });

/** Distance from `p` to the segment `a → b`. */
function pointToSegment(p: PanelPoint, a: PanelPoint, b: PanelPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t =
    length2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Least distance between two segments. Every segment of a panel is horizontal or vertical (or a point), so when they
 * cross, a horizontal and a vertical one do; otherwise the least distance is at an end of one of them.
 */
export function segmentDistance(
  a: PanelPoint,
  b: PanelPoint,
  c: PanelPoint,
  d: PanelPoint,
): number {
  const between = (v: number, p: number, q: number) => v >= Math.min(p, q) && v <= Math.max(p, q);
  const horizontal = (p: PanelPoint, q: PanelPoint) => p.y === q.y && p.x !== q.x;
  const vertical = (p: PanelPoint, q: PanelPoint) => p.x === q.x && p.y !== q.y;
  const crosses =
    (horizontal(a, b) && vertical(c, d) && between(c.x, a.x, b.x) && between(a.y, c.y, d.y)) ||
    (vertical(a, b) && horizontal(c, d) && between(a.x, c.x, d.x) && between(c.y, a.y, b.y));
  if (crosses) return 0;
  return Math.min(
    pointToSegment(a, c, d),
    pointToSegment(b, c, d),
    pointToSegment(c, a, b),
    pointToSegment(d, a, b),
  );
}

/** A piece of the panel as geometry: a point (a hole or a bomb) or a segment (a barrier, a moving hole's track). */
interface Piece {
  readonly name: string;
  readonly kind: 'pit' | 'barrier';
  readonly a: PanelPoint;
  readonly b: PanelPoint;
}

const middle = (piece: Piece): PanelPoint => ({
  x: (piece.a.x + piece.b.x) / 2,
  y: (piece.a.y + piece.b.y) / 2,
});

function pieces(panel: PanelSpec): Piece[] {
  const point = (name: string, [x, y]: HoleTuple): Piece => ({
    name,
    kind: 'pit',
    a: { x, y },
    b: { x, y },
  });
  return [
    ...panel.holes.map((hole, i) => point(`Hole ${String(i)}`, hole)),
    ...(panel.bombs ?? []).map((bomb, i) => point(`Bomb ${String(i)}`, bomb)),
    ...(panel.movers ?? []).map(([y, left, right], i): Piece => ({
      name: `Moving hole ${String(i)}`,
      kind: 'pit',
      a: { x: left, y },
      b: { x: right, y },
    })),
    ...(panel.barriers ?? []).map(([x, bottom, top], i): Piece => ({
      name: `Barrier ${String(i)}`,
      kind: 'barrier',
      a: { x, y: bottom },
      b: { x, y: top },
    })),
  ];
}

function countIssues(panel: PanelSpec): PanelIssue[] {
  const L = PANEL_LIMITS;
  const { holes, targets, holeRadius: r } = panel;
  const issues: PanelIssue[] = [];
  if (holes.length < L.minHoles || holes.length > L.maxHoles) {
    issues.push(
      issue(
        'HOLE_COUNT',
        `A panel has ${String(L.minHoles)} to ${String(L.maxHoles)} holes, not ${String(holes.length)}.`,
      ),
    );
  }
  if (r < L.minHoleRadius || r > L.maxHoleRadius) {
    issues.push(
      issue(
        'HOLE_RADIUS',
        `The hole radius is ${String(L.minHoleRadius)} to ${String(L.maxHoleRadius)}, not ${String(r)}.`,
      ),
    );
  }
  if (targets.length < L.minTargets || targets.length > L.maxTargets) {
    issues.push(
      issue(
        'TARGET_COUNT',
        `A panel has ${String(L.minTargets)} to ${String(L.maxTargets)} targets, not ${String(targets.length)}.`,
      ),
    );
  }
  const obstacles: [string, number, number][] = [
    ['bombs', panel.bombs?.length ?? 0, L.maxBombs],
    ['barriers', panel.barriers?.length ?? 0, L.maxBarriers],
    ['moving holes', panel.movers?.length ?? 0, L.maxMovers],
  ];
  for (const [what, count, max] of obstacles) {
    if (count > max) {
      issues.push(
        issue(
          'OBSTACLE_COUNT',
          `A panel has at most ${String(max)} ${what}, not ${String(count)}.`,
        ),
      );
    }
  }
  return issues;
}

/** A hole or a bomb: entirely inside the panel, reachable and above the bottom band. */
function pitIssues(name: string, [x, y]: HoleTuple, r: number): PanelIssue[] {
  const at = [{ x, y }];
  const issues: PanelIssue[] = [];
  if (x < r || x > PANEL_SPACE.width - r || y + r > PANEL_SPACE.height) {
    issues.push(issue('OUT_OF_BOUNDS', `${name} is not entirely inside the panel.`, at));
  } else if (y > BAR_MAX) {
    issues.push(issue('UNREACHABLE', `${name} is above the highest bar (${String(BAR_MAX)}).`, at));
  }
  if (y - r < PANEL_LIMITS.bottomBand) {
    issues.push(
      issue(
        'IN_BOTTOM_BAND',
        `${name} reaches into the bottom band (${String(PANEL_LIMITS.bottomBand)}).`,
        at,
      ),
    );
  }
  return issues;
}

function barrierIssues([x, bottom, top]: BarrierTuple, index: number): PanelIssue[] {
  const L = PANEL_LIMITS;
  const name = `Barrier ${String(index)}`;
  const at = [{ x, y: (bottom + top) / 2 }];
  const issues: PanelIssue[] = [];
  const length = top - bottom;
  if (length < L.minBarrierLength || length > L.maxBarrierLength) {
    issues.push(
      issue(
        'BARRIER_LENGTH',
        `${name} is ${String(length)} long, not ${String(L.minBarrierLength)} to ${String(L.maxBarrierLength)}.`,
        at,
      ),
    );
  }
  if (x < L.barrierMargin || x > PANEL_SPACE.width - L.barrierMargin) {
    issues.push(
      issue(
        'OUT_OF_BOUNDS',
        `${name} is less than ${String(L.barrierMargin)} from a side of the panel.`,
        at,
      ),
    );
  }
  if (bottom < L.bottomBand) {
    issues.push(
      issue(
        'IN_BOTTOM_BAND',
        `${name} reaches into the bottom band (${String(L.bottomBand)}).`,
        at,
      ),
    );
  }
  return issues;
}

function moverIssues([y, left, right]: MoverTuple, index: number, r: number): PanelIssue[] {
  const L = PANEL_LIMITS;
  const name = `Moving hole ${String(index)}`;
  const at = [{ x: (left + right) / 2, y }];
  const issues: PanelIssue[] = [];
  if (right - left < L.minMoverTravel) {
    issues.push(
      issue(
        'MOVER_TRAVEL',
        `${name} travels ${String(right - left)}, less than ${String(L.minMoverTravel)}.`,
        at,
      ),
    );
  }
  if (left < r || right > PANEL_SPACE.width - r || y + r > PANEL_SPACE.height) {
    issues.push(issue('OUT_OF_BOUNDS', `${name} is not entirely inside the panel.`, at));
  } else if (y > BAR_MAX) {
    issues.push(issue('UNREACHABLE', `${name} is above the highest bar (${String(BAR_MAX)}).`, at));
  }
  if (y - r < L.bottomBand) {
    issues.push(
      issue(
        'IN_BOTTOM_BAND',
        `${name} reaches into the bottom band (${String(L.bottomBand)}).`,
        at,
      ),
    );
  }
  return issues;
}

/** Two pieces too close: holes need a gap between their edges, a ball must fit next to a barrier. */
function overlapIssue(a: Piece, b: Piece, r: number): PanelIssue | null {
  const L = PANEL_LIMITS;
  const distance = segmentDistance(a.a, a.b, b.a, b.b);
  let gap: number;
  let least: number;
  if (a.kind === 'pit' && b.kind === 'pit') {
    gap = distance - 2 * r;
    least = L.holeGap;
  } else if (a.kind === 'barrier' && b.kind === 'barrier') {
    gap = distance;
    least = L.barrierGap;
  } else {
    gap = distance - r;
    least = L.barrierClearance;
  }
  if (gap >= least) return null;
  return issue(
    'OVERLAP',
    `${a.name} and ${b.name.toLowerCase()} are ${String(Math.round(gap))} apart, less than ${String(least)}.`,
    [middle(a), middle(b)],
  );
}

/**
 * Every reason the panel cannot be played; empty when it is valid. Counts and the radius are checked first: when
 * they fail, nothing else is (a crafted panel cannot make validation expensive).
 */
export function validatePanel(panel: PanelSpec): PanelIssue[] {
  const counts = countIssues(panel);
  if (counts.length > 0) return counts;

  const { holes, targets, holeRadius: r } = panel;
  const issues: PanelIssue[] = [];
  const seen = new Set<number>();
  targets.forEach((index, i) => {
    const position = String(i + 1);
    const hole = holes[index];
    if (!Number.isInteger(index) || !hole) {
      issues.push(issue('TARGET_UNKNOWN', `Target ${position} names no hole (${String(index)}).`));
    } else if (seen.has(index)) {
      issues.push(
        issue('TARGET_REPEATED', `Target ${position} repeats hole ${String(index)}.`, [
          { x: hole[0], y: hole[1] },
        ]),
      );
    } else {
      seen.add(index);
    }
  });

  holes.forEach((hole, i) => issues.push(...pitIssues(`Hole ${String(i)}`, hole, r)));
  (panel.bombs ?? []).forEach((bomb, i) => issues.push(...pitIssues(`Bomb ${String(i)}`, bomb, r)));
  (panel.barriers ?? []).forEach((barrier, i) => issues.push(...barrierIssues(barrier, i)));
  (panel.movers ?? []).forEach((mover, i) => issues.push(...moverIssues(mover, i, r)));

  const all = pieces(panel);
  for (let a = 0; a < all.length; a += 1) {
    for (let b = a + 1; b < all.length; b += 1) {
      const first = all[a];
      const second = all[b];
      if (!first || !second) continue;
      const found = overlapIssue(first, second, r);
      if (found) issues.push(found);
    }
  }
  return issues;
}
