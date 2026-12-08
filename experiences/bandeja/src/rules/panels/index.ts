// Built-in panels (GDD §6, "Presets"), from the fewest targets to the most, and the stages a room moves through
// (GDD §3, "Stages"). Each preset must pass `validatePanel` with its obstacles (checked by `panels.test.ts`).
import { PANEL_PRESET_NAMES, type PanelName, type PanelPresetName } from '../../contracts.js';
import { playedPanel, type PanelSpec } from '../panel.js';

import { climb } from './climb.js';
import { finale } from './finale.js';
import { maze } from './maze.js';
import { stroll } from './stroll.js';
import { warmup } from './warmup.js';
import { zigzag } from './zigzag.js';

export const PANEL_PRESETS: Readonly<Record<PanelPresetName, PanelSpec>> = {
  warmup,
  stroll,
  zigzag,
  climb,
  maze,
  finale,
};

/** The part of the configuration that picks the panels. */
export interface PanelChoice {
  panelPreset: PanelName;
  panel?: PanelSpec | null | undefined;
  obstacles: boolean;
}

/** The panel a configuration starts on: the preset, or the custom `panel` when `panelPreset` is `custom`. */
export function resolvePanelSpec(configuration: Omit<PanelChoice, 'obstacles'>): PanelSpec {
  return panelNamed(configuration, configuration.panelPreset);
}

/** The panel called `name` in a room, before obstacles: a preset, or the room's custom panel. */
function panelNamed(configuration: Omit<PanelChoice, 'obstacles'>, name: PanelName): PanelSpec {
  if (name !== 'custom') return PANEL_PRESETS[name];
  if (!configuration.panel) throw new Error('custom panel without holes');
  return configuration.panel;
}

/** The panel called `name` as a room plays it: obstacles only when the room turns them on. */
export function playedPanelNamed(configuration: PanelChoice, name: PanelName): PanelSpec {
  return playedPanel(panelNamed(configuration, name), configuration.obstacles);
}

/** One stage: the panel's name and the panel as played. */
export interface Stage {
  name: PanelName;
  panel: PanelSpec;
}

/**
 * The stages of a room (GDD §3, "Stages"): the six presets in order, starting at the room's preset; a custom room has
 * its own panel only.
 */
export function stagesOf(configuration: PanelChoice): { stages: Stage[]; start: number } {
  const names: readonly PanelName[] =
    configuration.panelPreset === 'custom' ? ['custom'] : PANEL_PRESET_NAMES;
  return {
    stages: names.map((name) => ({ name, panel: playedPanelNamed(configuration, name) })),
    start: Math.max(0, names.indexOf(configuration.panelPreset)),
  };
}
