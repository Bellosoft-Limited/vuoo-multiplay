import { describe, expect, it } from 'vitest';

import { TRACK_PRESET_NAMES, type TrackPresetName } from '../../contracts.js';
import { speedLimit, V_MAX } from '../physics.js';
import { buildTrack, curvatureAt, validateTrack } from '../track.js';
import { resolveRoomTracks, TRACK_PRESETS } from './index.js';

// Lap lengths at the time of writing, for reference when tuning physics: classic ≈ 3627 px, rectangle ≈ 3315 px,
// figure8 ≈ 3398 px, hairpins ≈ 4291 px, grandprix ≈ 4092 px.
const BRIDGES: Readonly<Record<TrackPresetName, number>> = {
  classic: 0,
  rectangle: 0,
  figure8: 1,
  hairpins: 0,
  grandprix: 1,
};

describe.each(TRACK_PRESET_NAMES)('preset %s', (name) => {
  const spec = TRACK_PRESETS[name];

  it('passes validation at every lane count', () => {
    for (const lanes of [1, 2, 3, 4, 5]) expect(validateTrack(spec, lanes)).toEqual([]);
  });

  it(`has ${BRIDGES[name]} crossover(s)`, () => {
    expect(buildTrack(spec, 5).crossings).toHaveLength(BRIDGES[name]);
  });

  it('needs a lift somewhere at difficulty 1: full throttle all the way flies off', () => {
    const track = buildTrack(spec, 5);
    const tightest = Math.max(...track.samples.map((p) => Math.abs(p.curvature)));
    expect(speedLimit(tightest, 1)).toBeLessThan(V_MAX);
  });

  it('starts on a straight', () => {
    const track = buildTrack(spec, 5);
    for (let d = -60; d <= 60; d += 4) expect(curvatureAt(track, d)).toBeLessThan(1 / 300);
  });

  it('is resolved by its name', () => {
    expect(resolveRoomTracks({ trackPreset: name })).toEqual([{ spec, preset: name, name: null }]);
  });
});

describe('presets', () => {
  it('are all different layouts', () => {
    const layouts = new Set(TRACK_PRESET_NAMES.map((name) => JSON.stringify(TRACK_PRESETS[name])));
    expect(layouts.size).toBe(TRACK_PRESET_NAMES.length);
  });

  it('resolve a custom track to its own points', () => {
    const track = {
      points: [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ] as [number, number][],
    };
    expect(resolveRoomTracks({ trackPreset: 'custom', track })).toEqual([
      { spec: track, preset: null, name: null },
    ]);
    expect(() => resolveRoomTracks({ trackPreset: 'custom' })).toThrow();
  });

  it('resolve a cup to one track per round, in order', () => {
    const points: [number, number][] = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ];
    const tracks = resolveRoomTracks({
      trackPreset: 'cup',
      cup: { rounds: [{ preset: 'rectangle' }, { name: 'Mine', points }, { preset: 'rectangle' }] },
    });
    expect(tracks).toEqual([
      { spec: TRACK_PRESETS.rectangle, preset: 'rectangle', name: null },
      { spec: { points }, preset: null, name: 'Mine' },
      { spec: TRACK_PRESETS.rectangle, preset: 'rectangle', name: null },
    ]);
    expect(() => resolveRoomTracks({ trackPreset: 'cup' })).toThrow();
  });
});
