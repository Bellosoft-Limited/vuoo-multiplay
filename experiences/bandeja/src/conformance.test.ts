import { runExperienceConformance, type ConformanceOptions } from '@vuoo/experience-sdk/testing';

import { bandejaExperience } from './index.js';

const options: ConformanceOptions = {
  validConfigurations: [{}],
  invalidConfigurations: [{ locale: 'pt-BR' }, { rounds: 3 }, null],
  validCommands: [
    { type: 'bandeja.tap', actor: 'participant', payload: {} },
    { type: 'bandeja.round.reset', actor: 'host', payload: {} },
  ],
  invalidCommands: [
    // The client never sends a score: only the intention.
    { type: 'bandeja.tap', actor: 'participant', payload: { taps: 100 } },
    { type: 'bandeja.round.reset', actor: 'host', payload: { roundNumber: 2 } },
  ],
};

runExperienceConformance(bandejaExperience, options);
