import type { PresentationDisplay } from '@vuoo/experience-sdk';
import { runExperienceConformance, type ConformanceOptions } from '@vuoo/experience-sdk/testing';
import { describe } from 'vitest';

import { DISPLAY, tictaccrazyExperience } from './index.js';

import { options as samples } from './conformance-options.js';

const options: ConformanceOptions = samples;

runExperienceConformance(tictaccrazyExperience, options);

// The tictaccrazy also proves the other presentation mode, so a copied game passes whichever it picks.
const otherModes = (['required', 'none'] as const).filter((mode) => mode !== DISPLAY);

function withDisplay(display: PresentationDisplay) {
  const { manifest } = tictaccrazyExperience;
  const { server, controller } = manifest.entrypoints;
  return {
    ...tictaccrazyExperience,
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
