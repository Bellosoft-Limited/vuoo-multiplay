import { describe, expect, it } from 'vitest';

import { TRACK_LIMITS, validateTrack, type TrackIssue } from '../rules/track.js';
import { TRACK_PRESETS } from '../rules/tracks/index.js';
import { presetPoints, type EditorPoint } from './track-editor-model.js';
import {
  applySuggestion,
  MAX_CANDIDATES,
  searchSuggestion,
  standing,
  type TrackSuggestion,
} from './track-editor-suggest.js';

/** Runs a search to the end, counting the candidates it checked. */
function run(points: readonly EditorPoint[], lanes = 5) {
  const issues = validateTrack({ points: points }, lanes);
  const search = searchSuggestion(points, lanes, issues);
  let steps = 0;
  for (;;) {
    const next = search.next();
    if (next.done) return { issues, suggestion: next.value, steps };
    steps++;
  }
}

/** The classic preset with its fourth point pulled out of line: one curve becomes too tight. */
function brokenClassic(): EditorPoint[] {
  return presetPoints('classic').map(([x, y], i): EditorPoint =>
    i === 3 ? [x + 140, y + 90] : [x, y],
  );
}

const issue = (code: TrackIssue['code'], params: Record<string, number>): TrackIssue =>
  ({ code, message: '', params, places: [] }) as unknown as TrackIssue;

describe('track editor suggestions', () => {
  it('suggests nothing for a valid track or one that is still being drawn', () => {
    expect(run(presetPoints('oval')).suggestion).toBeNull();
    expect(run(presetPoints('oval')).steps).toBe(0);
    expect(
      run([
        [100, 100],
        [500, 100],
        [500, 500],
      ]).suggestion,
    ).toBeNull();
  });

  it('finds the smallest single move that makes a broken track valid', () => {
    const points = brokenClassic();
    const { issues, suggestion, steps } = run(points);
    expect(issues.map((i) => i.code)).toEqual(['TOO_TIGHT']);
    expect(suggestion).toMatchObject({ kind: 'move', complete: true });
    if (!suggestion) throw new Error('no suggestion');
    const applied = applySuggestion(points, suggestion);
    expect(validateTrack({ points: applied.points }, 5)).toEqual([]);
    // Only the suggested point moved, and it stays inside the space.
    expect(applied.points.filter((p, i) => p !== points[i])).toHaveLength(1);
    expect(steps).toBeLessThanOrEqual(MAX_CANDIDATES);
  });

  it('leads a broken track of every preset to a valid one in a few applied suggestions', () => {
    for (const [name, spec] of Object.entries(TRACK_PRESETS)) {
      let points: EditorPoint[] = spec.points.map(([x, y], i): EditorPoint =>
        i === 5 ? [Math.max(0, x - 80), Math.min(900, y + 60)] : [x, y],
      );
      for (let round = 0; round < 3 && validateTrack({ points: points }, 5).length; round++) {
        const { suggestion } = run(points);
        if (!suggestion) break;
        points = applySuggestion(points, suggestion).points;
      }
      expect(validateTrack({ points: points }, 5), name).toEqual([]);
    }
  });

  it('applies a move or an added point and selects that point', () => {
    const square: EditorPoint[] = [
      [400, 200],
      [1200, 200],
      [1200, 700],
      [400, 700],
    ];
    const move: TrackSuggestion = { kind: 'move', index: 2, to: [1250, 750], complete: true };
    expect(applySuggestion(square, move)).toEqual({
      points: [square[0], square[1], [1250, 750], square[3]],
      index: 2,
    });
    const add: TrackSuggestion = { kind: 'add', after: 3, at: [300, 450], complete: false };
    expect(applySuggestion(square, add)).toEqual({ points: [...square, [300, 450]], index: 4 });
  });

  it('adds no point to a track that already has the most points', () => {
    const full = Array.from({ length: TRACK_LIMITS.maxPoints }, (_, i): EditorPoint => [
      800 + Math.round(600 * Math.cos((i / TRACK_LIMITS.maxPoints) * 2 * Math.PI)),
      450 + Math.round(40 * Math.sin((i / TRACK_LIMITS.maxPoints) * 2 * Math.PI)),
    ]);
    const { suggestion } = run(full);
    expect(suggestion?.kind).not.toBe('add');
  });

  it('ranks how close a track is to valid', () => {
    // Valid beats everything; getting further through the rules beats being less wrong at an earlier one.
    expect(standing([])[0]).toBe(Infinity);
    const tight = (radius: number) => standing([issue('TOO_TIGHT', { radius, min: 75 })]);
    const overlap = standing([issue('OVERLAP', { distance: 10, min: 120 })]);
    expect(overlap[0]).toBeGreaterThan(tight(74)[0]);
    // At the same rule, a smaller shortfall is closer.
    expect(tight(60)[1]).toBeGreaterThan(tight(30)[1]);
    // The same first rule failing, fewer rules failing is closer.
    const both = standing([
      issue('OUT_OF_BOUNDS', { margin: 71 }),
      issue('TOO_TIGHT', { radius: 30, min: 75 }),
    ]);
    const one = standing([issue('OUT_OF_BOUNDS', { margin: 71 })]);
    expect(one[0]).toBe(both[0]);
    expect(one[2]).toBeGreaterThan(both[2]);
  });
});
