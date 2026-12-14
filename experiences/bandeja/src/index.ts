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
  panelPlayPayloadSchema,
  targetScoredPayloadSchema,
  type BandejaConfiguration,
  type PanelName,
} from './contracts.js';
import { validatePanel } from './rules/panel.js';
import { stageNamesOf } from './rules/panels/index.js';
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

/**
 * The list of the Panel host action (GDD §3, "Stages"): the presets by their form labels, then the room's custom
 * panel by its name, when it has one.
 */
function panelOption(configuration: BandejaConfiguration, name: PanelName) {
  const custom = name === 'custom' ? configuration.panel?.name : undefined;
  return custom
    ? { value: name, label: 'bandeja.admin.customPanel', params: { name: custom } }
    : { value: name, label: `bandeja.config.panelPreset.option.${name}` };
}

export function defineBandeja(options: BandejaOptions = {}) {
  return defineExperience<BandejaConfiguration>({
    manifest: {
      key: 'vuoo.bandeja',
      name: 'Bandeja Cooperativa',
      version: '0.5.0',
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
        // The list shows the panel played now, from the public state, until the host picks another.
        {
          command: BANDEJA_COMMANDS.panelPlay,
          label: 'bandeja.admin.playPanel',
          choice: { label: 'bandeja.admin.choosePanel', current: 'panel' },
        },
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
      [BANDEJA_COMMANDS.matchStart]: { actors: ['host'], payload: emptyPayloadSchema },
      [BANDEJA_COMMANDS.matchEnd]: { actors: ['host'], payload: emptyPayloadSchema },
      [BANDEJA_COMMANDS.panelPlay]: { actors: ['host'], payload: panelPlayPayloadSchema },
    },
    hostActionOptions: (configuration) => ({
      [BANDEJA_COMMANDS.panelPlay]: stageNamesOf(configuration).map((name) =>
        panelOption(configuration, name),
      ),
    }),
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
