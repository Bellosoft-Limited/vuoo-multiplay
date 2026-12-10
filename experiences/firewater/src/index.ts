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
  gemCollectedPayloadSchema,
  inputSetPayloadSchema,
  levelClearedPayloadSchema,
  levelFailedPayloadSchema,
  levelPlayPayloadSchema,
  levelStartedPayloadSchema,
  playerDiedPayloadSchema,
  type FirewaterConfiguration,
} from './contracts.js';
import { validateLevel, type Level } from './rules/level.js';
import { levelSetOf } from './rules/levels/index.js';
import { createFirewater, type FirewaterOptions } from './server/firewater.js';

export * from './contracts.js';
export * from './rules/level.js';
export * from './rules/levels/index.js';
export * from './rules/state.js';
export { createFirewater, type FirewaterOptions, type Scheduler } from './server/firewater.js';
export { catalogs, type FirewaterKey } from './catalogs.js';

/**
 * The configuration schema plus the level rules (GDD §6, `validateLevel`) for every custom level, refused as
 * `INVALID_CONFIGURATION` with the path of what failed. Whether a level can be solved is not checked.
 */
const configurationSchema = firewaterConfigurationSchema.superRefine((config, ctx) => {
  config.customLevels?.forEach((level, index) => {
    for (const issue of validateLevel(level)) {
      ctx.addIssue({
        code: 'custom',
        path: ['customLevels', index, ...issue.path],
        message: issue.message,
      });
    }
  });
});

/**
 * One entry of Play level's list (GDD §10): "Level 2: Hold On" for a built-in level, in the creator's language, and
 * "Level 11: <its name>" for a custom one, whose name is the creator's text.
 */
function playOption(level: Level & { name?: string }, index: number) {
  const value = String(index + 1);
  return level.name === undefined
    ? { value, label: `firewater.config.startLevel.option.${value}` }
    : { value, label: 'firewater.level.title', params: { number: index + 1, name: level.name } };
}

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
        { command: FIREWATER_COMMANDS.levelPause, label: 'firewater.admin.pauseLevel' },
        { command: FIREWATER_COMMANDS.levelResume, label: 'firewater.admin.resumeLevel' },
        { command: FIREWATER_COMMANDS.levelPrevious, label: 'firewater.admin.previousLevel' },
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
        // Any level at any moment, chosen from a list of the room's levels (ADR-0020): the built-in ones, then the
        // creator's own (`hostActionOptions`).
        {
          command: FIREWATER_COMMANDS.levelPlay,
          label: 'firewater.admin.playLevel',
          // The list shows the level being played until the host picks another.
          choice: { label: 'firewater.admin.chooseLevel', current: 'levelNumber' },
        },
      ],
      // No `pause` capability: the game freezes in its own `paused` phase, for an offline player or the host's Pause
      // (GDD §3).
      capabilities: ['multiplayer', 'controller'],
      entrypoints: { server: 'server', display: 'display', controller: 'controller' },
    },
    configurationSchema,
    // The Runtime refuses a disallowed role and a payload outside the schema before the game sees it.
    commands: {
      [FIREWATER_COMMANDS.inputSet]: { actors: ['participant'], payload: inputSetPayloadSchema },
      [FIREWATER_COMMANDS.levelStart]: { actors: ['host'], payload: emptyPayloadSchema },
      [FIREWATER_COMMANDS.levelPause]: { actors: ['host'], payload: emptyPayloadSchema },
      [FIREWATER_COMMANDS.levelResume]: { actors: ['host'], payload: emptyPayloadSchema },
      [FIREWATER_COMMANDS.levelNext]: { actors: ['host'], payload: emptyPayloadSchema },
      [FIREWATER_COMMANDS.levelPrevious]: { actors: ['host'], payload: emptyPayloadSchema },
      [FIREWATER_COMMANDS.levelRestart]: { actors: ['host'], payload: emptyPayloadSchema },
      [FIREWATER_COMMANDS.levelPlay]: { actors: ['host'], payload: levelPlayPayloadSchema },
    },
    hostActionOptions: (configuration) => ({
      [FIREWATER_COMMANDS.levelPlay]: levelSetOf(configuration).map(playOption),
    }),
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
