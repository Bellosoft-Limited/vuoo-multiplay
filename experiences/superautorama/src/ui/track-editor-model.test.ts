import { createTranslator, messageParams, type Locale, type MessageValue } from '@vuoo/i18n';
import { describe, expect, it } from 'vitest';

import { catalogs } from '../catalogs.js';
import { MAX_LANES, TRACK_PRESET_NAMES } from '../contracts.js';
import {
  buildTrack,
  TRACK_ISSUE_CODES,
  TRACK_LIMITS,
  validateTrack,
  type TrackIssue,
  type TrackIssueCode,
  type TrackIssueParams,
} from '../rules/track.js';
import { TRACK_PRESETS } from '../rules/tracks/index.js';
import {
  addPoint,
  carryFlat,
  CARRY_DISTANCE,
  clampPoint,
  crossingMarkSpot,
  crossingSpots,
  DEFAULT_LANES,
  deletePoint,
  insertPoint,
  ISSUE_KEYS,
  issueMessage,
  lanesOf,
  movePoint,
  nudgePoint,
  parseFlat,
  parseTrackValue,
  presetFlat,
  presetPoints,
  previewGeometry,
  reverseDirection,
  screenToSpace,
  toggleFlat,
  toTrackValue,
  trackChoiceOf,
  parseCupValue,
  toCupValue,
  type EditorPoint,
} from './track-editor-model.js';

const square: EditorPoint[] = [
  [400, 200],
  [1200, 200],
  [1200, 700],
  [400, 700],
];

describe('track editor model', () => {
  it('clamps points to the 1600 × 900 space and rounds them', () => {
    expect(clampPoint(-20, 950.4)).toEqual([0, 900]);
    expect(clampPoint(1700, -1)).toEqual([1600, 0]);
    expect(clampPoint(10.4, 20.6)).toEqual([10, 21]);
  });

  it('always adds a point after the last one, in the order the points are added', () => {
    expect(addPoint([], [10, 20])).toEqual({ points: [[10, 20]], index: 0 });
    expect(addPoint([[10, 20]], [300.7, 400.2])).toEqual({
      points: [
        [10, 20],
        [301, 400],
      ],
      index: 1,
    });
    // Even right beside a side of the loop, the point goes at the end: no reordering.
    expect(addPoint(square, [1250, 450])).toEqual({
      points: [...square, [1250, 450]],
      index: 4,
    });
    expect(addPoint(square, [800, 150])?.index).toBe(4);
  });

  it('inserts a point between two points only when asked to', () => {
    expect(insertPoint(square, 1, [1250, 450])).toEqual([
      square[0],
      square[1],
      [1250, 450],
      square[2],
      square[3],
    ]);
    // After the last point: between it and point 1, so at the end.
    expect(insertPoint(square, 3, [350.4, 450])).toEqual([...square, [350, 450]]);
    expect(insertPoint(square, 7, [1, 1])).toEqual(square);
  });

  it('adds no point beyond the most a track may have', () => {
    const full = Array.from({ length: TRACK_LIMITS.maxPoints }, (_, i): EditorPoint => [
      i * 10,
      100,
    ]);
    expect(addPoint(full, [5, 5])).toBeNull();
  });

  it('moves, nudges and deletes points, staying inside the space', () => {
    expect(movePoint(square, 1, [2000, -50])[1]).toEqual([1600, 0]);
    expect(movePoint(square, 9, [1, 1])).toEqual(square);
    expect(nudgePoint(square, 0, -10, 1)[0]).toEqual([390, 201]);
    expect(nudgePoint([[2, 899]], 0, -10, 10)[0]).toEqual([0, 900]);
    expect(deletePoint(square, 2)).toEqual([square[0], square[1], square[3]]);
    // Edits return new lists.
    expect(square[1]).toEqual([1200, 200]);
  });

  it('reverses the race direction from the same start point', () => {
    expect(reverseDirection(square)).toEqual([square[0], square[3], square[2], square[1]]);
    expect(reverseDirection([])).toEqual([]);
    expect(reverseDirection(reverseDirection(square))).toEqual(square);
  });

  it('emits integer points, or nothing for an empty track', () => {
    expect(
      toTrackValue([
        [1.4, 2.6],
        [3, 4],
      ]),
    ).toEqual({
      points: [
        [1, 3],
        [3, 4],
      ],
    });
    expect(toTrackValue([])).toBeUndefined();
    // Flat crossings only when there are some, sorted.
    expect(toTrackValue([[1, 2]], [1, 0])).toEqual({ points: [[1, 2]], flat: [0, 1] });
    expect(toTrackValue([[1, 2]], [])).toEqual({ points: [[1, 2]] });
    expect(toTrackValue([], [0])).toBeUndefined();
  });

  it('reads the flat crossings of an untrusted value, keeping only crossing indexes', () => {
    expect(parseFlat({ points: [], flat: [1, 0, 1] })).toEqual([0, 1]);
    expect(parseFlat({ flat: [0, 2, -1, 0.5, '1', null] })).toEqual([0]);
    expect(parseFlat({ flat: 'all' })).toEqual([]);
    expect(parseFlat({ points: [] })).toEqual([]);
    expect(parseFlat(null)).toEqual([]);
  });

  it('switches a crossing between a bridge and a flat crossing', () => {
    expect(toggleFlat([], 1)).toEqual([1]);
    expect(toggleFlat([1], 0)).toEqual([0, 1]);
    expect(toggleFlat([0, 1], 0)).toEqual([1]);
  });

  it('carries each flat crossing to the crossing nearest where it was, and drops one that is gone', () => {
    const before = [
      { x: 500, y: 400 },
      { x: 1100, y: 400 },
    ];
    // The edit moved both a little and put a new crossing first.
    const after = [
      { x: 200, y: 200 },
      { x: 520, y: 390 },
      { x: 1090, y: 430 },
    ];
    expect(carryFlat([1], before, after)).toEqual([2]);
    expect(carryFlat([0, 1], before, after)).toEqual([1, 2]);
    // Gone: nothing near where it was.
    expect(carryFlat([0], before, [{ x: 500 + CARRY_DISTANCE + 1, y: 400 }])).toEqual([]);
    expect(carryFlat([0], before, [])).toEqual([]);
    // Two flat crossings never land on the same one.
    expect(
      carryFlat(
        [0, 1],
        [
          { x: 500, y: 400 },
          { x: 510, y: 400 },
        ],
        [{ x: 505, y: 400 }],
      ),
    ).toEqual([0]);
    // Unknown crossings on either side: the indexes stay for the checks to judge.
    expect(carryFlat([1], null, after)).toEqual([1]);
    expect(carryFlat([1], before, null)).toEqual([1]);
  });

  it('finds where the crossings of a drawing are, or says it cannot tell', () => {
    expect(crossingSpots(presetPoints('figure8'), 5)).toHaveLength(1);
    expect(crossingSpots(square, 5)).toEqual([]);
    expect(crossingSpots(square.slice(0, 3), 5)).toBeNull();
  });

  it('puts a crossing button on the grass beside the crossing, off the centre lines where points go', () => {
    for (const name of ['figure8', 'grandprix'] as const) {
      const track = buildTrack(TRACK_PRESETS[name], 5);
      const [crossing] = track.crossings;
      if (!crossing) throw new Error('no crossing');
      const [x, y] = crossingMarkSpot(track, crossing);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(Math.hypot(x - crossing.x, y - crossing.y)).toBeLessThan(160);
      // Off the asphalt of both passes.
      const nearest = Math.min(...track.samples.map((p) => Math.hypot(p.x - x, p.y - y)));
      expect(nearest).toBeGreaterThan(track.halfWidth);
    }
  });

  it('gives the flat crossings of the built-in tracks', () => {
    expect(presetFlat('figure8')).toEqual([]);
    expect(presetFlat('figure8Flat')).toEqual([0]);
    expect(presetPoints('figure8Flat')).toEqual(presetPoints('figure8'));
  });

  it('reads an untrusted field value defensively', () => {
    expect(
      parseTrackValue({
        points: [
          [1, 2],
          [3.6, 4],
          [-5, 2000],
        ],
      }),
    ).toEqual([
      [1, 2],
      [4, 4],
      [0, 900],
    ]);
    for (const value of [
      undefined,
      null,
      'points',
      42,
      [],
      {},
      { points: 'x' },
      { points: [[1, 2, 3]] },
      { points: [[1]] },
      { points: [['1', 2]] },
      { points: [[1, Number.NaN]] },
      { points: [[1, Infinity]] },
      { points: [{ x: 1, y: 2 }] },
      { points: Array.from({ length: TRACK_LIMITS.maxPoints + 1 }, () => [1, 1]) },
    ]) {
      expect(parseTrackValue(value), JSON.stringify(value)).toEqual([]);
    }
  });

  it('copies a preset to start from', () => {
    for (const name of TRACK_PRESET_NAMES) {
      const points = presetPoints(name);
      expect(points).toEqual(TRACK_PRESETS[name].points);
      expect(points).not.toBe(TRACK_PRESETS[name].points);
    }
  });

  it('maps the pointer through the letterbox to the virtual space', () => {
    // A 16:9 surface: no letterbox.
    expect(screenToSpace(110, 70, { left: 10, top: 20, width: 800, height: 450 })).toEqual([
      200, 100,
    ]);
    // Twice as tall as needed: the space is centred vertically.
    expect(screenToSpace(400, 450, { left: 0, top: 0, width: 800, height: 900 })).toEqual([
      800, 450,
    ]);
    expect(screenToSpace(0, 0, { left: 0, top: 0, width: 800, height: 900 })).toEqual([0, 0]);
    // Outside the drawn space: clamped.
    expect(screenToSpace(900, 1000, { left: 0, top: 0, width: 800, height: 450 })).toEqual([
      1600, 900,
    ]);
    expect(screenToSpace(5, 5, { left: 0, top: 0, width: 0, height: 0 })).toBeNull();
  });

  it('reads lanes and the selected track from the other fields', () => {
    expect(DEFAULT_LANES).toBe(MAX_LANES);
    expect(lanesOf({ lanes: 2 })).toBe(2);
    for (const lanes of [undefined, 0, 6, 2.5, '3']) expect(lanesOf({ lanes })).toBe(DEFAULT_LANES);
    expect(trackChoiceOf({ trackPreset: 'custom' })).toBe('custom');
    expect(trackChoiceOf({ trackPreset: 'cup' })).toBe('cup');
    expect(trackChoiceOf({ trackPreset: 'rectangle' })).toBe('rectangle');
    expect(trackChoiceOf({})).toBe('classic');
    expect(trackChoiceOf({ trackPreset: 'moon' })).toBe('classic');
  });

  it('reads the rounds of a cup value, skipping what is not a round, and writes them back', () => {
    const points = [
      [10.4, 20.6],
      [30, 40],
    ];
    const rounds = parseCupValue({
      rounds: [
        { preset: 'rectangle' },
        { name: 'Mine', points, flat: [0] },
        { preset: 'moon' },
        3,
        null,
      ],
    });
    expect(rounds).toEqual([
      { kind: 'preset', preset: 'rectangle' },
      {
        kind: 'drawn',
        name: 'Mine',
        points: [
          [10, 21],
          [30, 40],
        ],
        flat: [0],
      },
    ]);
    expect(toCupValue(rounds)).toEqual({
      rounds: [
        { preset: 'rectangle' },
        {
          name: 'Mine',
          points: [
            [10, 21],
            [30, 40],
          ],
          flat: [0],
        },
      ],
    });
    expect(parseCupValue('nope')).toEqual([]);
    expect(
      parseCupValue({ rounds: Array.from({ length: 12 }, () => ({ preset: 'rectangle' })) }),
    ).toHaveLength(8);
    expect(toCupValue([])).toBeUndefined();
    expect(toCupValue([{ kind: 'drawn', name: '  Padded  ', points: [], flat: [] }])).toEqual({
      rounds: [{ name: 'Padded', points: [] }],
    });
  });

  it('previews the full track when it is cheap to build, without crossings when it folds, else nothing', () => {
    const figure8 = presetPoints('figure8');
    const full = previewGeometry(figure8, [], 5, validateTrack({ points: figure8 }, 5));
    expect(full?.crossings).toHaveLength(1);
    expect(full?.crossings[0]?.flat).toBe(false);
    const flat = previewGeometry(figure8, [0], 5, validateTrack({ points: figure8, flat: [0] }, 5));
    expect(flat?.crossings[0]?.flat).toBe(true);
    // Back and forth along one line: far too tight, previewed without looking for crossings.
    const folded = Array.from({ length: 64 }, (_, i): EditorPoint =>
      i % 2 ? [905, 509] : [695, 391],
    );
    const foldedIssues = validateTrack({ points: folded }, 5);
    expect(foldedIssues.map((issue) => issue.code)).toContain('TOO_TIGHT');
    expect(previewGeometry(folded, [], 5, foldedIssues)?.crossings).toEqual([]);
    // Corner to corner: too long to sample while dragging.
    const zigzag = Array.from({ length: 64 }, (_, i): EditorPoint =>
      i % 2 ? [1600, 900] : [0, 0],
    );
    expect(previewGeometry(zigzag, [], 5, validateTrack({ points: zigzag }, 5))).toBeNull();
    expect(
      previewGeometry(square.slice(0, 3), [], 5, validateTrack({ points: square.slice(0, 3) }, 5)),
    ).toBeNull();
  });
});

describe('track issue messages', () => {
  /** One issue per code, with the parameters `validateTrack` gives it. */
  const samples: { [C in TrackIssueCode]: TrackIssueParams[C] } = {
    POINT_COUNT: { count: 3, min: 4, max: 64 },
    NOT_FINITE: {},
    TOO_LONG: { length: 20000, max: 16000 },
    TOO_SHORT: { length: 1200, min: 1500 },
    OUT_OF_BOUNDS: { margin: 79 },
    TOO_TIGHT: { radius: 60, min: 83 },
    TOO_MANY_CROSSINGS: { max: 2 },
    CROSSING_ANGLE: { angle: 26, min: 30 },
    CROSSING_IN_CURVE: { radius: 300, reach: 160 },
    CROSSING_NEAR_START: { clearance: 200 },
    FLAT_MISSING: { count: 1, index: 2 },
    OVERLAP: { distance: 100, min: 142 },
  };
  const issueOf = (code: TrackIssueCode) =>
    ({ code, message: '', params: samples[code], places: [] }) as TrackIssue;

  it('has a message key for every issue code', () => {
    expect(Object.keys(ISSUE_KEYS).sort()).toEqual([...TRACK_ISSUE_CODES].sort());
    expect(new Set(Object.values(ISSUE_KEYS)).size).toBe(TRACK_ISSUE_CODES.length);
  });

  it.each(['en-GB', 'pt-BR'] as Locale[])(
    'fills every placeholder of every issue message from its params in %s',
    (locale) => {
      const t = createTranslator(locale, catalogs);
      for (const code of TRACK_ISSUE_CODES) {
        const { key, params } = issueMessage(issueOf(code));
        const message = (catalogs[locale] as Record<string, MessageValue | undefined>)[key];
        expect(message, `${locale} ${key}`).toBeDefined();
        for (const name of messageParams(message as MessageValue)) {
          expect(Object.keys(params), `${locale} ${key} {${name}}`).toContain(name);
        }
        const text = t(key, params);
        expect(text, `${locale} ${key}`).not.toMatch(/[{}]/);
        expect(text).not.toBe(key);
      }
    },
  );

  it('phrases a real issue with its numbers', () => {
    const t = createTranslator('en-GB', catalogs);
    const [issue] = validateTrack({ points: square.slice(0, 3) }, 5);
    expect(issue?.code).toBe('POINT_COUNT');
    const { key, params } = issueMessage(issue as TrackIssue);
    expect(t(key, params)).toBe('The track needs 4 to 64 points; it has 3.');
    expect(t('superautorama.editor.issue.pointCount', { count: 0, min: 4, max: 64 })).toBe(
      'Add at least 4 points: the track has none yet.',
    );
  });
});
