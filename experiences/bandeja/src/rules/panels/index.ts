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
}

/** The panel a configuration starts on: the preset, or the custom `panel` when `panelPreset` is `custom`. */
export function resolvePanelSpec(configuration: PanelChoice): PanelSpec {
  return panelNamed(configuration, configuration.panelPreset);
}

/** The panel called `name` in a room, with all its obstacles: a preset, or the room's custom panel. */
export function panelNamed(configuration: PanelChoice, name: PanelName): PanelSpec {
  if (name !== 'custom') return PANEL_PRESETS[name];
  if (!configuration.panel) throw new Error('custom panel without holes');
  return configuration.panel;
}

/**
 * The panels a room can play, in the order of its panel list (GDD §3, "Stages"): the six presets, then the room's
 * custom panel when it has one.
 */
export function stageNamesOf(configuration: PanelChoice): PanelName[] {
  const custom =
    configuration.panelPreset === 'custom' && configuration.panel ? ['custom' as const] : [];
  return [...PANEL_PRESET_NAMES, ...custom];
}

/** One stage: the panel's name, the panel with its obstacles and the panel without them. */
export interface Stage {
  name: PanelName;
  panel: PanelSpec;
  plain: PanelSpec;
}

/** The stages of a room, and the one it starts on: its own panel (GDD §3, "Stages"). */
export function stagesOf(configuration: PanelChoice): { stages: Stage[]; start: number } {
  const names = stageNamesOf(configuration);
  return {
    stages: names.map((name) => {
      const panel = panelNamed(configuration, name);
      return { name, panel, plain: playedPanel(panel, false) };
    }),
    start: Math.max(0, names.indexOf(configuration.panelPreset)),
  };
}
