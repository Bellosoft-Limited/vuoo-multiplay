// Fire x Water (experiences/firewater/GDD.md): a cooperative puzzle platformer for two. The big screen shows the whole
// level; each phone controls one character. The server simulates both characters and decides deaths, gems, doors,
// clears and the clock.
import { defineExperience, SDK_VERSION } from '@vuoo/experience-sdk';

import {
  doorOpenedPayloadSchema,
  emptyPayloadSchema,
  FIREWATER_COMMANDS,
  FIREWATER_EVENTS,
  firewaterConfigurationSchema,
  LEVEL_PLAY_COMMANDS,
  levelPlayCommand,
  START_LEVELS,
  gemCollectedPayloadSchema,
  inputSetPayloadSchema,
  levelClearedPayloadSchema,
  levelFailedPayloadSchema,
  levelStartedPayloadSchema,
  playerDiedPayloadSchema,
  type FirewaterConfiguration,
} from './contracts.js';
import { createFirewater, type FirewaterOptions } from './server/firewater.js';

export * from './contracts.js';
export * from './rules/level.js';
export * from './rules/levels/index.js';
export * from './rules/state.js';
export { createFirewater, type FirewaterOptions, type Scheduler } from './server/firewater.js';
export { catalogs, type FirewaterKey } from './catalogs.js';

export function defineFirewater(options: FirewaterOptions = {}) {
  return defineExperience<FirewaterConfiguration>({
    manifest: {
      key: 'vuoo.firewater',
      name: 'Fire x Water',
      version: '0.1.0',
      sdkVersion: SDK_VERSION,
      locales: ['pt-BR', 'en-GB'],
      catalog: {
        title: 'firewater.catalog.title',
        description: 'firewater.catalog.description',
        icon: 'assets/icon.svg',
        players: { min: 2, max: 2 },
        order: 50,
        visibility: 'listed',
      },
      description:
        'Cooperative puzzle platformer for two: Fire and Water open the way for each other and reach their doors in time.',
      // The level lives on the big screen, which the creator's screen shows and only watches (ADR-0008). The room runs
      // the game from the moment it opens: the players gather in the game's lobby and the host starts each level with
      // the host actions (room settings, and Game controls on the big screen; ADR-0019).
      presentation: { display: 'required', creator: 'display' },
      hostActions: [
        { command: FIREWATER_COMMANDS.levelStart, label: 'firewater.admin.startLevel' },
        { command: FIREWATER_COMMANDS.levelNext, label: 'firewater.admin.nextLevel' },
        {
          command: FIREWATER_COMMANDS.levelRestart,
          label: 'firewater.admin.restartLevel',
          confirm: {
            title: 'firewater.admin.restartTitle',
            description: 'firewater.admin.restartBody',
            action: 'firewater.admin.restartConfirm',
          },
        },
        // Any level at any moment, labelled with its name like the start level option of the room form.
        ...START_LEVELS.map((level) => ({
          command: levelPlayCommand(level),
          label: `firewater.config.startLevel.option.${level}`,
        })),
      ],
      // No `pause`: the freeze while a player is offline is the game's own phase (GDD §3).
      capabilities: ['multiplayer', 'controller'],
      entrypoints: { server: 'server', display: 'display', controller: 'controller' },
    },
    configurationSchema: firewaterConfigurationSchema,
    // The Runtime refuses a disallowed role and a payload outside the schema before the game sees it.
    commands: {
      [FIREWATER_COMMANDS.inputSet]: { actors: ['participant'], payload: inputSetPayloadSchema },
      [FIREWATER_COMMANDS.levelStart]: { actors: ['host'], payload: emptyPayloadSchema },
      [FIREWATER_COMMANDS.levelNext]: { actors: ['host'], payload: emptyPayloadSchema },
      [FIREWATER_COMMANDS.levelRestart]: { actors: ['host'], payload: emptyPayloadSchema },
      ...Object.fromEntries(
        LEVEL_PLAY_COMMANDS.map((type) => [
          type,
          { actors: ['host' as const], payload: emptyPayloadSchema },
        ]),
      ),
    },
    events: {
      [FIREWATER_EVENTS.levelStarted]: { payload: levelStartedPayloadSchema },
      [FIREWATER_EVENTS.playerDied]: { payload: playerDiedPayloadSchema },
      [FIREWATER_EVENTS.gemCollected]: { payload: gemCollectedPayloadSchema },
      [FIREWATER_EVENTS.doorOpened]: { payload: doorOpenedPayloadSchema },
      [FIREWATER_EVENTS.levelCleared]: { payload: levelClearedPayloadSchema },
      [FIREWATER_EVENTS.levelFailed]: { payload: levelFailedPayloadSchema },
    },
    create: () => createFirewater(options),
  });
}

export const firewaterExperience = defineFirewater();
