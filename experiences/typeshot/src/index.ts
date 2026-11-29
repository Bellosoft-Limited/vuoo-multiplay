// TypeShot: a typing game for events. Words fall towards the player's ship; typing them destroys
// them. The server is the authority (deterministic simulation replayed from the phone's keystrokes).
import { defineExperience, SDK_VERSION } from '@vuoo/experience-sdk';

import {
  emptyPayloadSchema,
  gameFinishedPayloadSchema,
  keysTypedPayloadSchema,
  roundResetPayloadSchema,
  TYPESHOT_COMMANDS,
  TYPESHOT_EVENTS,
  typeshotConfigurationSchema,
  wordDestroyedPayloadSchema,
  type TypeshotConfiguration,
} from './contracts.js';
import { createTypeshot, type TypeshotOptions } from './server/typeshot.js';

export * from './contracts.js';
export { createTypeshot, secureRandom, type TypeshotOptions } from './server/typeshot.js';
export * from './rules/look.js';
export * from './rules/random.js';
export * from './rules/schedule.js';
// `RoundSummary` is exported by the contracts (same shape); the simulation's own type stays internal.
export {
  advance,
  applyKey,
  createRound,
  distanceAt,
  isLetter,
  letterOf,
  phaseAt,
  replay,
  summaryOf,
  type Phase,
  type RoundState,
  type SimulationFact,
  type WordState,
  type WordStatus,
} from './rules/simulation.js';
export * from './rules/stats.js';
export { catalogs, type TypeshotKey } from './catalogs.js';
export { PT_BR_REPERTOIRE } from './content/pt-br-words.js';

/**
 * TypeShot definition for the server registry. `options` exists only so tests can fix the clock
 * and the randomness; the server uses the default definition, `typeshotExperience`.
 */
export function defineTypeshot(options: TypeshotOptions = {}) {
  return defineExperience<TypeshotConfiguration>({
    manifest: {
      key: 'vuoo.typeshot',
      name: 'TypeShot',
      version: '0.1.0',
      sdkVersion: SDK_VERSION,
      // Only pt-BR has a word repertoire (migration plan Phase 4); en-GB is added with its content pack.
      locales: ['pt-BR'],
      catalog: {
        title: 'typeshot.catalog.title',
        description: 'typeshot.catalog.description',
        icon: 'assets/icon.svg',
        players: { min: 1, max: 100 },
        order: 100,
        visibility: 'listed',
      },
      description: 'Typing game: words fall towards your ship; type them before they hit.',
      // The arena and the ranking need the big screen; people join a running round (ADR-0008).
      // The creator's screen is the big screen, which only watches (ADR-0008); New round lives in the room settings.
      presentation: { display: 'required', creator: 'display' },
      hostActions: [
        {
          command: TYPESHOT_COMMANDS.roundReset,
          label: 'typeshot.admin.newRound',
          confirm: {
            title: 'typeshot.admin.confirmTitle',
            description: 'typeshot.admin.confirmBody',
            action: 'typeshot.admin.confirm',
          },
        },
      ],
      capabilities: ['multiplayer', 'controller'],
      // One phone entrypoint: the player screen, plus "new round" in host mode (ADR-0008).
      entrypoints: {
        server: 'server',
        display: 'display',
        controller: 'controller',
      },
    },
    configurationSchema: typeshotConfigurationSchema,
    // The Runtime refuses a disallowed role and a payload outside the schema before the game sees it.
    commands: {
      [TYPESHOT_COMMANDS.gameStart]: { actors: ['participant'], payload: emptyPayloadSchema },
      [TYPESHOT_COMMANDS.keysTyped]: { actors: ['participant'], payload: keysTypedPayloadSchema },
      [TYPESHOT_COMMANDS.roundReset]: { actors: ['host'], payload: emptyPayloadSchema },
    },
    events: {
      [TYPESHOT_EVENTS.wordDestroyed]: { payload: wordDestroyedPayloadSchema },
      [TYPESHOT_EVENTS.gameFinished]: { payload: gameFinishedPayloadSchema },
      [TYPESHOT_EVENTS.roundReset]: { payload: roundResetPayloadSchema },
    },
    create: () => createTypeshot(options),
  });
}

export const typeshotExperience = defineTypeshot();
