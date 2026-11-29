// Stackles: cooperative jelly platformer (docs/implementation-plan.md; experience key `vuoo.stackles`).
import { defineExperience, SDK_VERSION } from '@vuoo/experience-sdk';

import {
  emptyPayloadSchema,
  inputSetPayloadSchema,
  levelStartedPayloadSchema,
  momentPayloadSchema,
  STACKLES_COMMANDS,
  STACKLES_EVENTS,
  stacklesConfigurationSchema,
  type StacklesConfiguration,
} from './contracts.js';
import { createStackles } from './server/stackles.js';

export * from './contracts.js';
export { createStackles, type Scheduler, type StacklesOptions } from './server/stackles.js';
export { catalogs, type StacklesKey } from './catalogs.js';

export const stacklesExperience = defineExperience<StacklesConfiguration>({
  manifest: {
    key: 'vuoo.stackles',
    name: 'Stackles',
    version: '0.2.0',
    sdkVersion: SDK_VERSION,
    description: 'Cooperative jelly platformer: stack, push and carry each other through the gate.',
    locales: ['pt-BR', 'en-GB'],
    catalog: {
      title: 'stackles.catalog.title',
      description: 'stackles.catalog.description',
      icon: 'assets/icon.svg',
      players: { min: 2, max: 100 },
      order: 200,
      visibility: 'listed',
    },
    // The stage lives on the big screen, which the creator's screen shows and only watches (ADR-0008). The room
    // runs the game from the moment it opens (ADR-0008): players gather in the game's own lobby and the host
    // starts each level from the room settings.
    presentation: { display: 'required', creator: 'display' },
    hostActions: [
      { command: STACKLES_COMMANDS.levelStart, label: 'stackles.admin.start' },
      {
        command: STACKLES_COMMANDS.levelReset,
        label: 'stackles.admin.reset',
        confirm: {
          title: 'stackles.admin.resetConfirmTitle',
          description: 'stackles.admin.resetConfirmBody',
          action: 'stackles.admin.resetConfirmAction',
        },
      },
    ],
    capabilities: ['multiplayer', 'controller'],
    entrypoints: {
      server: 'server',
      display: 'display',
      controller: 'controller',
    },
  },
  configurationSchema: stacklesConfigurationSchema,
  commands: {
    [STACKLES_COMMANDS.inputSet]: { actors: ['participant'], payload: inputSetPayloadSchema },
    [STACKLES_COMMANDS.levelStart]: { actors: ['host'], payload: emptyPayloadSchema },
    [STACKLES_COMMANDS.levelReset]: { actors: ['host'], payload: emptyPayloadSchema },
  },
  events: {
    [STACKLES_EVENTS.levelStarted]: { payload: levelStartedPayloadSchema },
    [STACKLES_EVENTS.moment]: { payload: momentPayloadSchema },
  },
  create: () => createStackles(),
});
