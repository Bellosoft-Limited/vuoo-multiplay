// The panel (GDD §6): hole centres in the 1000 × 1200 space (`y` up from the bottom), one radius for every hole, and
// the targets in the order they light up. Pure: `validatePanel` is the geometry check the configuration runs at room
// creation; each issue carries a stable code and an English diagnostic for developers.
import { PANEL_SPACE } from '../contracts.js';
import { BAR_MAX } from './physics.js';

export type HoleTuple = readonly [x: number, y: number];

export interface PanelSpec {
  holeRadius: number;
  holes: readonly HoleTuple[];
  /** Indices into `holes`, in the order they light up. */
  targets: readonly number[];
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
  /** No hole reaches below this height: a ball after a loss appears there. */
  bottomBand: 240,
  /** Least distance between the edges of two holes. */
  holeGap: 20,
} as const;

export const PANEL_ISSUE_CODES = [
  'HOLE_COUNT',
  'HOLE_RADIUS',
  'TARGET_COUNT',
  'TARGET_UNKNOWN',
  'TARGET_REPEATED',
  'OUT_OF_BOUNDS',
  'UNREACHABLE',
  'IN_BOTTOM_BAND',
  'OVERLAP',
] as const;
export type PanelIssueCode = (typeof PANEL_ISSUE_CODES)[number];

export interface PanelIssue {
  readonly code: PanelIssueCode;
  /** English diagnostic for developers and tests; the server answers an invalid configuration with the field only. */
  readonly message: string;
}

const issue = (code: PanelIssueCode, message: string): PanelIssue => ({ code, message });

/**
 * Every reason the panel cannot be played; empty when it is valid. Counts and the radius are checked first: when
 * they fail, nothing else is (a crafted panel cannot make validation expensive).
 */
export function validatePanel(panel: PanelSpec): PanelIssue[] {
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
  if (issues.length > 0) return issues;

  const seen = new Set<number>();
  targets.forEach((index, i) => {
    const position = String(i + 1);
    if (!Number.isInteger(index) || index < 0 || index >= holes.length) {
      issues.push(issue('TARGET_UNKNOWN', `Target ${position} names no hole (${String(index)}).`));
    } else if (seen.has(index)) {
      issues.push(issue('TARGET_REPEATED', `Target ${position} repeats hole ${String(index)}.`));
    } else {
      seen.add(index);
    }
  });

  holes.forEach(([x, y], hole) => {
    if (x < r || x > PANEL_SPACE.width - r || y + r > PANEL_SPACE.height) {
      issues.push(issue('OUT_OF_BOUNDS', `Hole ${String(hole)} is not entirely inside the panel.`));
    } else if (y > BAR_MAX) {
      issues.push(
        issue('UNREACHABLE', `Hole ${String(hole)} is above the highest bar (${String(BAR_MAX)}).`),
      );
    }
    if (y - r < L.bottomBand) {
      issues.push(
        issue(
          'IN_BOTTOM_BAND',
          `Hole ${String(hole)} reaches into the bottom band (${String(L.bottomBand)}).`,
        ),
      );
    }
  });

  for (let a = 0; a < holes.length; a += 1) {
    for (let b = a + 1; b < holes.length; b += 1) {
      const [ax, ay] = holes[a] ?? [0, 0];
      const [bx, by] = holes[b] ?? [0, 0];
      const gap = Math.hypot(ax - bx, ay - by) - 2 * r;
      if (gap < L.holeGap) {
        issues.push(
          issue(
            'OVERLAP',
            `Holes ${String(a)} and ${String(b)} are ${String(Math.round(gap))} apart, less than ${String(L.holeGap)}.`,
          ),
        );
      }
    }
  }
  return issues;
}
