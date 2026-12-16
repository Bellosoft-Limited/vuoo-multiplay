import type { PresentationDisplay } from '@vuoo/experience-sdk';
import {
  configLabelProblems,
  runExperienceConformance,
  type ConformanceOptions,
} from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import { catalogs } from './catalogs.js';

import { DISPLAY, tictaccrazyExperience } from './index.js';

import { options as samples } from './conformance-options.js';

const options: ConformanceOptions = samples;

runExperienceConformance(tictaccrazyExperience, options);

describe('room form', () => {
  it('labels every field and option in both locales', () => {
    expect(configLabelProblems(tictaccrazyExperience, catalogs)).toEqual([]);
  });

  it('refuses the pairs the lobby refuses', () => {
    const parse = (config: object) => tictaccrazyExperience.configurationSchema.safeParse(config);
    expect(parse({ game: 'powers', mode: 'arena' }).success).toBe(false);
    expect(parse({ moveLimit: 4 }).success).toBe(false);
    expect(parse({ game: 'ghost', moveLimit: 4 }).success).toBe(true);
    expect(parse({ control: 'admin', size: '5', moveLimit: 0 }).success).toBe(true);
  });
});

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
