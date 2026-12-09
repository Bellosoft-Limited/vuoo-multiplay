import { runExperienceConformance, type ConformanceOptions } from '@vuoo/experience-sdk/testing';

import { tictacarenaExperience } from './index.js';
import { toArenaType } from './namespace.js';

import { options as gameOptions } from '../conformance-options.js';

/** The samples of the game with the type in the Arena namespace. */
const rename = <T extends { type: string }>(samples: readonly T[]): T[] =>
  samples.map((sample) => ({ ...sample, type: toArenaType(sample.type) }));

const options: ConformanceOptions = {
  validConfigurations: [{}],
  invalidConfigurations: gameOptions.invalidConfigurations,
  validCommands: rename(gameOptions.validCommands),
  invalidCommands: rename(gameOptions.invalidCommands),
};

runExperienceConformance(tictacarenaExperience, options);
