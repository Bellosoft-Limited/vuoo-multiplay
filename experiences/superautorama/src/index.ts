// Super Autorama (experiences/superautorama/GDD.md): a slot-car race. The big screen shows the track; each phone is
// the throttle trigger of one car. The server simulates every car and decides deslots, laps and results.
import { defineExperience, SDK_VERSION } from '@vuoo/experience-sdk';

import {
  bananaResolvedPayloadSchema,
  carDeslottedPayloadSchema,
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

/** The configuration schema plus the track geometry check (GDD §6), refused as `INVALID_CONFIGURATION`. */
const configurationSchema = superautoramaConfigurationSchema.superRefine((config, ctx) => {
  if (!config.track) return;
  for (const issue of validateTrack(config.track, config.lanes)) {
    ctx.addIssue({ code: 'custom', path: ['track'], message: issue.message });
  }
});

export function defineSuperautorama(options: SuperautoramaOptions = {}) {
  return defineExperience<SuperautoramaConfiguration>({
    manifest: {
      key: 'vuoo.superautorama',
      name: 'Super Autorama',
      version: '0.2.0',
      sdkVersion: SDK_VERSION,
      locales: ['pt-BR', 'en-GB'],
      catalog: {
        title: 'superautorama.catalog.title',
        description: 'superautorama.catalog.description',
        icon: 'assets/icon.svg',
        players: { min: 1, max: 5 },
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
    },
    create: () => createSuperautorama(options),
  });
}

export const superautoramaExperience = defineSuperautorama();
