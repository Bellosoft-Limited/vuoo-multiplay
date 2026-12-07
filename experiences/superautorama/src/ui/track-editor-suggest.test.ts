import { describe, expect, it } from 'vitest';

import { TRACK_LIMITS, validateTrack } from '../rules/track.js';
import { TRACK_PRESETS } from '../rules/tracks/index.js';
import { presetPoints, type EditorPoint } from './track-editor-model.js';
import {
  applySuggestion,
  MAX_CANDIDATES,
  MAX_CHANGES,
  searchSuggestion,
  type TrackSuggestion,
} from './track-editor-suggest.js';

/** Runs a search to the end, counting the candidates it checked. */
function run(points: readonly EditorPoint[], lanes = 5) {
  const issues = validateTrack({ points }, lanes);
  const search = searchSuggestion(points, lanes, issues);
  let steps = 0;
  for (;;) {
    const next = search.next();
    if (next.done) return { issues, suggestion: next.value, steps };
    steps++;
  }
}

/** Runs a search that must make the track valid, and checks what it suggests. */
function fix(points: readonly EditorPoint[], lanes = 5): TrackSuggestion {
  const { suggestion, steps } = run(points, lanes);
  if (!suggestion) throw new Error('no suggestion');
  expect(suggestion.complete).toBe(true);
  expect(validateTrack({ points: [...suggestion.points] }, lanes)).toEqual([]);
  expect(suggestion.changes.length).toBeGreaterThan(0);
  expect(suggestion.changes.length).toBeLessThanOrEqual(MAX_CHANGES);
  expect(steps).toBeLessThanOrEqual(MAX_CANDIDATES);
  expectChangesToMatch(points, suggestion);
  return suggestion;
}

/** The changes account for every difference between the drawing and the suggested one. */
function expectChangesToMatch(points: readonly EditorPoint[], suggestion: TrackSuggestion): void {
  const { changes } = suggestion;
  const count = (kind: string) => changes.filter((change) => change.kind === kind).length;
  expect(suggestion.points).toHaveLength(points.length + count('add') - count('remove'));
  for (const change of changes) {
    if (change.kind === 'move') {
      expect(change.from).toEqual(points[change.index]);
      expect(suggestion.points).toContainEqual(change.to);
    } else if (change.kind === 'add') {
      expect(suggestion.points[change.index]).toEqual(change.at);
    } else {
      expect(change.at).toEqual(points[change.index]);
    }
  }
  // Every point is a whole number inside the space.
  for (const [x, y] of suggestion.points) {
    expect(Number.isInteger(x) && Number.isInteger(y)).toBe(true);
    expect(x >= 0 && x <= 1600 && y >= 0 && y <= 900).toBe(true);
  }
}

/** The classic preset with its fourth point pulled out of line: one curve becomes too tight. */
function brokenClassic(): EditorPoint[] {
  return presetPoints('classic').map(([x, y], i): EditorPoint =>
    i === 3 ? [x + 140, y + 90] : [x, y],
  );
}

describe('track editor suggestions', () => {
  it('suggests nothing for a valid track or one that is still being drawn', () => {
    expect(run(presetPoints('rectangle')).suggestion).toBeNull();
    expect(run(presetPoints('rectangle')).steps).toBe(0);
    expect(
      run([
        [100, 100],
        [500, 100],
        [500, 500],
      ]).suggestion,
    ).toBeNull();
  });

  it('fixes a single bad point with a single short move', () => {
    const points = brokenClassic();
    expect(run(points).issues.map((i) => i.code)).toEqual(['TOO_TIGHT']);
    const suggestion = fix(points);
    expect(suggestion.changes).toHaveLength(1);
    expect(suggestion.changes[0]).toMatchObject({ kind: 'move', index: 3 });
  });

  it('pulls a track clicked into the corners of the space back in, all at once', () => {
    // Every corner is out of bounds: no single move helps, so this used to get no suggestion at all.
    const corners: EditorPoint[] = [
      [60, 40],
      [1540, 40],
      [1540, 860],
      [60, 860],
    ];
    const suggestion = fix(corners);
    expect(suggestion.changes.every((change) => change.kind === 'move')).toBe(true);
  });

  it('opens up the tight corners of a hand-drawn L', () => {
    const l: EditorPoint[] = [
      [310, 59],
      [1473, 75],
      [1475, 704],
      [803, 692],
      [803, 431],
      [299, 431],
    ];
    expect(run(l).issues.map((i) => i.code)).toEqual(['OUT_OF_BOUNDS', 'TOO_TIGHT']);
    fix(l);
  });

  it('fixes a broken track of every preset in one suggestion', () => {
    for (const [name, spec] of Object.entries(TRACK_PRESETS)) {
      const points = spec.points.map(([x, y], i): EditorPoint =>
        i === 5 ? [Math.max(0, x - 80), Math.min(900, y + 60)] : [x, y],
      );
      expect(validateTrack({ points }, 5), name).not.toEqual([]);
      fix(points);
    }
  });

  it('describes a partial suggestion when the track cannot be fixed within the limits', () => {
    // A tangle of crossings around one spot: closer to valid is the best a few changes can do, if anything.
    const tangle = Array.from({ length: 24 }, (_, i): EditorPoint => {
      const a = (i * 2 * Math.PI * 7) / 24;
      return [Math.round(800 + 380 * Math.cos(a)), Math.round(450 + 330 * Math.sin(a))];
    });
    const { suggestion } = run(tangle);
    if (suggestion && !suggestion.complete) {
      expect(suggestion.changes.length).toBeLessThanOrEqual(MAX_CHANGES);
      expectChangesToMatch(tangle, suggestion);
    }
  });

  it('applies a suggestion and selects the point it changed, when it changed only one', () => {
    const square: EditorPoint[] = [
      [400, 200],
      [1200, 200],
      [1200, 700],
      [400, 700],
    ];
    const moved: EditorPoint[] = [square[0], square[1], [1250, 750], square[3]] as EditorPoint[];
    expect(
      applySuggestion({
        points: moved,
        changes: [{ kind: 'move', index: 2, from: [1200, 700], to: [1250, 750] }],
        complete: true,
      }),
    ).toEqual({ points: moved, index: 2 });
    const added: EditorPoint[] = [...square, [300, 450]];
    expect(
      applySuggestion({
        points: added,
        changes: [{ kind: 'add', index: 4, at: [300, 450] }],
        complete: false,
      }),
    ).toEqual({ points: added, index: 4 });
    expect(
      applySuggestion({
        points: added,
        changes: [
          { kind: 'add', index: 4, at: [300, 450] },
          { kind: 'move', index: 0, from: [400, 200], to: [400, 210] },
        ],
        complete: true,
      }).index,
    ).toBeNull();
  });

  it('adds no point to a track that already has the most points', () => {
    const full = Array.from({ length: TRACK_LIMITS.maxPoints }, (_, i): EditorPoint => [
      800 + Math.round(600 * Math.cos((i / TRACK_LIMITS.maxPoints) * 2 * Math.PI)),
      450 + Math.round(40 * Math.sin((i / TRACK_LIMITS.maxPoints) * 2 * Math.PI)),
    ]);
    const { suggestion } = run(full);
    expect(suggestion?.points.length ?? 0).toBeLessThanOrEqual(TRACK_LIMITS.maxPoints);
    expect(suggestion?.changes.some((change) => change.kind === 'add') ?? false).toBe(false);
  });
});
