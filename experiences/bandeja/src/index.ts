// Bandeja Cooperativa (GDD.md): two players lift the two ends of one bar to carry a ball into the lit hole. The
// manifest, the commands and events the Runtime checks, and the configuration with its panel validation.
import { defineExperience, SDK_VERSION } from '@vuoo/experience-sdk';

import {
  BANDEJA_COMMANDS,
  BANDEJA_EVENTS,
  ballLostPayloadSchema,
  bandejaConfigurationSchema,
  emptyPayloadSchema,
  endSetPayloadSchema,
  matchDiscardedPayloadSchema,
  matchFinishedPayloadSchema,
  matchStartedPayloadSchema,
  readySetPayloadSchema,
  targetScoredPayloadSchema,
  type BandejaConfiguration,
} from './contracts.js';
import { validatePanel } from './rules/panel.js';
import { createBandeja, type BandejaOptions } from './server/bandeja.js';

export * from './contracts.js';
export * from './rules/panel.js';
export * from './rules/panels/index.js';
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
      version: '0.4.0',
      sdkVersion: SDK_VERSION,
      locales: ['pt-BR', 'en-GB'],
      catalog: {
        title: 'bandeja.catalog.title',
        description: 'bandeja.catalog.description',
        icon: 'assets/icon.svg',
        // Exactly two players, on the same team (GDD §2).
        players: { min: 2, max: 2 },
        order: 40,
        visibility: 'listed',
      },
      description:
        'Cooperative game: two players balance one bar to carry the ball into the lit hole.',
      // The big screen shows the panel; each phone is one end of the bar (GDD §2).
      presentation: { display: 'required', creator: 'display' },
      hostActions: [
        { command: BANDEJA_COMMANDS.matchStart, label: 'bandeja.admin.startMatch' },
        { command: BANDEJA_COMMANDS.panelPrevious, label: 'bandeja.admin.previousPanel' },
        { command: BANDEJA_COMMANDS.panelNext, label: 'bandeja.admin.nextPanel' },
        {
          command: BANDEJA_COMMANDS.matchEnd,
          label: 'bandeja.admin.endMatch',
          confirm: {
            title: 'bandeja.admin.endTitle',
            description: 'bandeja.admin.endBody',
            action: 'bandeja.admin.endConfirm',
          },
        },
      ],
      capabilities: ['multiplayer', 'controller'],
      entrypoints: { server: 'server', display: 'display', controller: 'controller' },
    },
    configurationSchema,
    // The Runtime refuses a disallowed role and a payload outside the schema before the game sees it.
    commands: {
      [BANDEJA_COMMANDS.endSet]: { actors: ['participant'], payload: endSetPayloadSchema },
      [BANDEJA_COMMANDS.readySet]: { actors: ['participant'], payload: readySetPayloadSchema },
      [BANDEJA_COMMANDS.matchStart]: { actors: ['host'], payload: emptyPayloadSchema },
      [BANDEJA_COMMANDS.matchEnd]: { actors: ['host'], payload: emptyPayloadSchema },
      [BANDEJA_COMMANDS.panelPrevious]: { actors: ['host'], payload: emptyPayloadSchema },
      [BANDEJA_COMMANDS.panelNext]: { actors: ['host'], payload: emptyPayloadSchema },
    },
    events: {
      [BANDEJA_EVENTS.matchStarted]: { payload: matchStartedPayloadSchema },
      [BANDEJA_EVENTS.targetScored]: { payload: targetScoredPayloadSchema },
      [BANDEJA_EVENTS.ballLost]: { payload: ballLostPayloadSchema },
      [BANDEJA_EVENTS.matchFinished]: { payload: matchFinishedPayloadSchema },
      [BANDEJA_EVENTS.matchDiscarded]: { payload: matchDiscardedPayloadSchema },
    },
    create: () => createBandeja(options),
  });
}

export const bandejaExperience = defineBandeja();
