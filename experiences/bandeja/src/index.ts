// Bandeja Cooperativa (GDD.md): two players lift the two ends of one bar to carry a ball into the lit hole. The
// commands, rules and screens are still the template's tap game; the game's own replace them layer by layer.
import { defineExperience, SDK_VERSION } from '@vuoo/experience-sdk';

import {
  emptyPayloadSchema,
  roundResetPayloadSchema,
  BANDEJA_COMMANDS,
  BANDEJA_EVENTS,
  bandejaConfigurationSchema,
  type BandejaConfiguration,
} from './contracts.js';
import { validatePanel } from './rules/panel.js';
import { createBandeja, type BandejaOptions } from './server/bandeja.js';

export * from './contracts.js';
export * from './rules/panel.js';
export * from './rules/panels/index.js';
export * from './rules/taps.js';
export { createBandeja, type BandejaOptions } from './server/bandeja.js';
export { catalogs, type BandejaKey } from './catalogs.js';

/** The configuration schema plus the panel geometry check (GDD §6), refused as `INVALID_CONFIGURATION`. */
const configurationSchema = bandejaConfigurationSchema.superRefine((config, ctx) => {
  if (!config.panel) return;
  for (const issue of validatePanel(config.panel)) {
    ctx.addIssue({ code: 'custom', path: ['panel'], message: issue.message });
  }
});

export function defineBandeja(options: BandejaOptions = {}) {
  return defineExperience<BandejaConfiguration>({
    manifest: {
      key: 'vuoo.bandeja',
      name: 'Bandeja Cooperativa',
      version: '0.1.0',
      sdkVersion: SDK_VERSION,
      locales: ['pt-BR', 'en-GB'],
      catalog: {
        title: 'bandeja.catalog.title',
        description: 'bandeja.catalog.description',
        icon: 'assets/icon.svg',
        // Exactly two players, on the same team (GDD §2).
        players: { min: 2, max: 2 },
        order: 40,
        // `listed` once the game is complete (GDD §12).
        visibility: 'hidden',
      },
      description:
        'Cooperative game: two players balance one bar to carry the ball into the lit hole.',
      // The big screen shows the panel; each phone is one end of the bar (GDD §2).
      presentation: { display: 'required', creator: 'display' },
      hostActions: [
        {
          command: BANDEJA_COMMANDS.roundReset,
          label: 'bandeja.admin.newRound',
          confirm: {
            title: 'bandeja.admin.confirmTitle',
            description: 'bandeja.admin.confirmBody',
            action: 'bandeja.admin.confirm',
          },
        },
      ],
      capabilities: ['multiplayer', 'controller'],
      entrypoints: { server: 'server', display: 'display', controller: 'controller' },
    },
    configurationSchema,
    // The Runtime refuses a disallowed role and a payload outside the schema before the game sees it.
    commands: {
      [BANDEJA_COMMANDS.tap]: { actors: ['participant'], payload: emptyPayloadSchema },
      [BANDEJA_COMMANDS.roundReset]: { actors: ['host'], payload: emptyPayloadSchema },
    },
    events: {
      [BANDEJA_EVENTS.roundReset]: { payload: roundResetPayloadSchema },
    },
    create: () => createBandeja(options),
  });
}

export const bandejaExperience = defineBandeja();
