// Built-in tracks (GDD §6, "Presets"). Each preset is a control-point list in the 1600 × 900 space and must pass
// `validateTrack` at 5 lanes (checked by `tracks.test.ts`).
import type { TrackPresetName } from '../../contracts.js';
import type { TrackSpec } from '../track.js';

import { classic } from './classic.js';
import { figure8 } from './figure8.js';
import { grandprix } from './grandprix.js';
import { hairpins } from './hairpins.js';
import { oval } from './oval.js';

export const TRACK_PRESETS: Readonly<Record<TrackPresetName, TrackSpec>> = {
  classic,
  oval,
  figure8,
  hairpins,
  grandprix,
};

/** The track a configuration races on: the preset, or the custom `track` when `trackPreset` is `custom`. */
export function resolveTrackSpec(configuration: {
  trackPreset: TrackPresetName | 'custom';
  track?: TrackSpec | undefined;
}): TrackSpec {
  if (configuration.trackPreset === 'custom') {
    if (!configuration.track) throw new Error('custom track without points');
    return configuration.track;
  }
  return TRACK_PRESETS[configuration.trackPreset];
}
