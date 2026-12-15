// Built-in tracks (GDD §6, "Presets"). Each preset is a control-point list in the 1600 × 900 space and must pass
// `validateTrack` at 5 lanes (checked by `tracks.test.ts`). A preset with bridges also comes with every crossing
// flat (`…Flat`): the same layout, where cars that meet at a crossing crash.
import type { CupRound, TrackChoice, TrackPresetName } from '../../contracts.js';
import type { TrackSpec } from '../track.js';

import { classic } from './classic.js';
import { figure8 } from './figure8.js';
import { grandprix } from './grandprix.js';
import { hairpins } from './hairpins.js';
import { rectangle } from './rectangle.js';

export const TRACK_PRESETS: Readonly<Record<TrackPresetName, TrackSpec>> = {
  classic,
  rectangle: rectangle,
  figure8,
  figure8Flat: { ...figure8, flat: [0] },
  hairpins,
  grandprix,
  grandprixFlat: { ...grandprix, flat: [0] },
};

/** A track a room races on: its points and what names it on the screens (a preset, or a drawn track's name). */
export interface RoomTrack {
  readonly spec: TrackSpec;
  /** The preset, or `null` for a drawn track. */
  readonly preset: TrackPresetName | null;
  /** The name of a drawn cup round; `null` for a preset or the custom `track`. */
  readonly name: string | null;
}

/**
 * The tracks a configuration races on, in order: one (the preset, or the custom `track` when `trackPreset` is
 * `custom`), or every round of the cup when it is `cup` (GDD §14).
 */
export function resolveRoomTracks(configuration: {
  trackPreset: TrackChoice;
  track?: TrackSpec | undefined;
  cup?: { rounds: readonly CupRound[] } | undefined;
}): RoomTrack[] {
  const choice = configuration.trackPreset;
  if (choice === 'custom') {
    if (!configuration.track) throw new Error('custom track without points');
    return [{ spec: configuration.track, preset: null, name: null }];
  }
  if (choice === 'cup') {
    if (!configuration.cup) throw new Error('cup without rounds');
    return configuration.cup.rounds.map((round) =>
      'preset' in round
        ? { spec: TRACK_PRESETS[round.preset], preset: round.preset, name: null }
        : {
            spec: round.flat
              ? { points: round.points, flat: round.flat }
              : { points: round.points },
            preset: null,
            name: round.name,
          },
    );
  }
  return [{ spec: TRACK_PRESETS[choice], preset: choice, name: null }];
}
