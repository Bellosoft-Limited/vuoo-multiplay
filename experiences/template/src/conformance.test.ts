import type { PresentationDisplay } from '@vuoo/experience-sdk';
import { runExperienceConformance, type ConformanceOptions } from '@vuoo/experience-sdk/testing';
import { describe } from 'vitest';

import { DISPLAY, templateExperience } from './index.js';

const options: ConformanceOptions = {
  validConfigurations: [{}],
  invalidConfigurations: [{ locale: 'pt-BR' }, { rounds: 3 }, null],
  validCommands: [
    { type: 'template.tap', actor: 'participant', payload: {} },
    { type: 'template.round.reset', actor: 'host', payload: {} },
  ],
  invalidCommands: [
    // The client never sends a score: only the intention.
    { type: 'template.tap', actor: 'participant', payload: { taps: 100 } },
    { type: 'template.round.reset', actor: 'host', payload: { roundNumber: 2 } },
  ],
};

runExperienceConformance(templateExperience, options);

// The template also proves the other presentation mode, so a copied game passes whichever it picks.
const otherModes = (['required', 'none'] as const).filter((mode) => mode !== DISPLAY);

function withDisplay(display: PresentationDisplay) {
  const { manifest } = templateExperience;
  const { server, controller } = manifest.entrypoints;
  return {
    ...templateExperience,
    manifest: {
      ...manifest,
      presentation: { display },
      entrypoints:
        display === 'none' ? { server, controller } : { server, controller, display: 'display' },
    },
  };
}

for (const display of otherModes) {
  describe(`presentation.display ${display}`, () => {
    runExperienceConformance(withDisplay(display), options);
  });
}
