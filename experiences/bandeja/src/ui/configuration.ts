// The room configuration as the screens read it: `context.configuration` is untyped on the client.
import { bandejaConfigurationSchema, type BandejaConfiguration } from '../contracts.js';
import type { PanelSpec } from '../rules/panel.js';
import { PANEL_PRESETS, resolvePanelSpec } from '../rules/panels/index.js';

/** The room configuration, or the defaults if it cannot be read (the server validated it at room creation). */
export function configurationOf(raw: unknown): BandejaConfiguration {
  const parsed = bandejaConfigurationSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : bandejaConfigurationSchema.parse({});
}

/** The panel the room plays on, resolved with the same `rules/` code as the server. */
export function panelOf(configuration: BandejaConfiguration): PanelSpec {
  try {
    return resolvePanelSpec(configuration);
  } catch {
    return PANEL_PRESETS.classic;
  }
}
