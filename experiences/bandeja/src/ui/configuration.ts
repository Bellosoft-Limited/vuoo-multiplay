// The room configuration as the screens read it: `context.configuration` is untyped on the client.
import { bandejaConfigurationSchema, type BandejaConfiguration } from '../contracts.js';
import { playedPanel, type PanelSpec } from '../rules/panel.js';
import { resolvePanelSpec } from '../rules/panels/index.js';

const defaults = (): BandejaConfiguration => bandejaConfigurationSchema.parse({});

/** The room configuration, or the defaults if it cannot be read (the server validated it at room creation). */
export function configurationOf(raw: unknown): BandejaConfiguration {
  const parsed = bandejaConfigurationSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : defaults();
}

/** The panel the room plays on, obstacles applied, resolved with the same `rules/` code as the server. */
export function panelOf(configuration: BandejaConfiguration): PanelSpec {
  try {
    return playedPanel(resolvePanelSpec(configuration), configuration.obstacles);
  } catch {
    const fallback = defaults();
    return playedPanel(resolvePanelSpec(fallback), fallback.obstacles);
  }
}
