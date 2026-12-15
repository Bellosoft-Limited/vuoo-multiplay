// Super Autorama (experiences/superautorama/GDD.md): a slot-car race. The big screen shows the track; each phone is
// the throttle trigger of one car. The server simulates every car and decides deslots, laps and results.
import { defineExperience, SDK_VERSION } from '@vuoo/experience-sdk';

import {
  bananaResolvedPayloadSchema,
  carDeslottedPayloadSchema,
  carEliminatedPayloadSchema,
  cupFinishedPayloadSchema,
  emptyPayloadSchema,
  lapCompletedPayloadSchema,
  powerUpAwardedPayloadSchema,
  powerUpUsedPayloadSchema,
  raceAbortedPayloadSchema,
  raceFinishedPayloadSchema,
  raceStartedPayloadSchema,
  SUPERAUTORAMA_COMMANDS,
  SUPERAUTORAMA_EVENTS,
  superautoramaConfigurationSchema,
  throttleSetPayloadSchema,
  type SuperautoramaConfiguration,
} from './contracts.js';
import { validateTrack } from './rules/track.js';
import { createSuperautorama, type SuperautoramaOptions } from './server/superautorama.js';

export * from './contracts.js';
export * from './rules/track.js';
export * from './rules/tracks/index.js';
export { createSuperautorama, type SuperautoramaOptions } from './server/superautorama.js';
export { catalogs, type SuperautoramaKey } from './catalogs.js';

/**
 * The configuration schema plus the track geometry check (GDD §6) of the custom track and of every drawn round of a
 * cup (GDD §14), refused as `INVALID_CONFIGURATION` with the path of what failed.
 */
const configurationSchema = superautoramaConfigurationSchema.superRefine((config, ctx) => {
  if (config.track) {
    for (const issue of validateTrack(config.track, config.lanes)) {
      ctx.addIssue({ code: 'custom', path: ['track'], message: issue.message });
    }
  }
  config.cup?.rounds.forEach((round, index) => {
    if (!('points' in round)) return;
    for (const issue of validateTrack(round, config.lanes)) {
      ctx.addIssue({
        code: 'custom',
        path: ['cup', 'rounds', index, 'points'],
        message: issue.message,
      });
    }
  });
});

export function defineSuperautorama(options: SuperautoramaOptions = {}) {
  return defineExperience<SuperautoramaConfiguration>({
    manifest: {
      key: 'vuoo.superautorama',
      name: 'Super Autorama',
      version: '0.5.0',
      sdkVersion: SDK_VERSION,
      locales: ['pt-BR', 'en-GB'],
      catalog: {
        title: 'superautorama.catalog.title',
        description: 'superautorama.catalog.description',
        icon: 'assets/icon.svg',
        // One seat per lane. `min` equal to `max` makes the room creation form ask for no participant limit:
        // every room takes 5 (min is information only; a race starts with one player).
        players: { min: 5, max: 5 },
        order: 30,
        visibility: 'listed',
      },
      description:
        'Slot-car race: the phone is the throttle; too fast into a curve and the car flies off.',
      presentation: { display: 'required', creator: 'display' },
      hostActions: [
        { command: SUPERAUTORAMA_COMMANDS.raceStart, label: 'superautorama.admin.startRace' },
        {
          command: SUPERAUTORAMA_COMMANDS.raceAbort,
          label: 'superautorama.admin.abortRace',
          confirm: {
            title: 'superautorama.admin.abortTitle',
            description: 'superautorama.admin.abortBody',
            action: 'superautorama.admin.abortConfirm',
          },
        },
        {
          command: SUPERAUTORAMA_COMMANDS.cupEnd,
          label: 'superautorama.admin.endCup',
          confirm: {
            title: 'superautorama.admin.endCupTitle',
            description: 'superautorama.admin.endCupBody',
            action: 'superautorama.admin.endCupConfirm',
          },
        },
      ],
      capabilities: ['multiplayer', 'controller'],
      entrypoints: { server: 'server', display: 'display', controller: 'controller' },
    },
    configurationSchema,
    // The Runtime refuses a disallowed role and a payload outside the schema before the game sees it.
    commands: {
      [SUPERAUTORAMA_COMMANDS.throttleSet]: {
        actors: ['participant'],
        payload: throttleSetPayloadSchema,
      },
      [SUPERAUTORAMA_COMMANDS.powerUpUse]: { actors: ['participant'], payload: emptyPayloadSchema },
      [SUPERAUTORAMA_COMMANDS.raceStart]: { actors: ['host'], payload: emptyPayloadSchema },
      [SUPERAUTORAMA_COMMANDS.raceAbort]: { actors: ['host'], payload: emptyPayloadSchema },
      [SUPERAUTORAMA_COMMANDS.cupEnd]: { actors: ['host'], payload: emptyPayloadSchema },
    },
    events: {
      [SUPERAUTORAMA_EVENTS.raceStarted]: { payload: raceStartedPayloadSchema },
      [SUPERAUTORAMA_EVENTS.carDeslotted]: { payload: carDeslottedPayloadSchema },
      [SUPERAUTORAMA_EVENTS.lapCompleted]: { payload: lapCompletedPayloadSchema },
      [SUPERAUTORAMA_EVENTS.raceFinished]: { payload: raceFinishedPayloadSchema },
      [SUPERAUTORAMA_EVENTS.raceAborted]: { payload: raceAbortedPayloadSchema },
      [SUPERAUTORAMA_EVENTS.powerUpAwarded]: { payload: powerUpAwardedPayloadSchema },
      [SUPERAUTORAMA_EVENTS.powerUpUsed]: { payload: powerUpUsedPayloadSchema },
      [SUPERAUTORAMA_EVENTS.bananaResolved]: { payload: bananaResolvedPayloadSchema },
      [SUPERAUTORAMA_EVENTS.cupFinished]: { payload: cupFinishedPayloadSchema },
      [SUPERAUTORAMA_EVENTS.carEliminated]: { payload: carEliminatedPayloadSchema },
    },
    create: () => createSuperautorama(options),
  });
}

export const superautoramaExperience = defineSuperautorama();
