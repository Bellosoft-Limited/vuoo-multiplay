// Built-in panels (GDD §6, "Presets"). Each must pass `validatePanel` (checked by `panels.test.ts`).
import type { PanelPresetName } from '../../contracts.js';
import type { PanelSpec } from '../panel.js';

import { classic } from './classic.js';
import { easy } from './easy.js';
import { hard } from './hard.js';

export const PANEL_PRESETS: Readonly<Record<PanelPresetName, PanelSpec>> = { easy, classic, hard };

/** The panel a configuration plays on: the preset, or the custom `panel` when `panelPreset` is `custom`. */
export function resolvePanelSpec(configuration: {
  panelPreset: PanelPresetName | 'custom';
  panel?: PanelSpec | undefined;
}): PanelSpec {
  if (configuration.panelPreset === 'custom') {
    if (!configuration.panel) throw new Error('custom panel without holes');
    return configuration.panel;
  }
  return PANEL_PRESETS[configuration.panelPreset];
}
