import type { PresentationDisplay } from '@vuoo/experience-sdk';
import { runExperienceConformance, type ConformanceOptions } from '@vuoo/experience-sdk/testing';
import { describe } from 'vitest';

import { DISPLAY, velhamalucaExperience } from './index.js';

const options: ConformanceOptions = {
  validConfigurations: [{}],
  invalidConfigurations: [{ locale: 'pt-BR' }, { rounds: 3 }, null],
  validCommands: [
    { type: 'velhamaluca.side.choose', actor: 'participant', payload: { side: 'X' } },
    { type: 'velhamaluca.move.push', actor: 'participant', payload: { edge: 'left', index: 0 } },
    { type: 'velhamaluca.match.start', actor: 'host', payload: {} },
    { type: 'velhamaluca.match.restart', actor: 'host', payload: {} },
    { type: 'velhamaluca.lobby.return', actor: 'host', payload: {} },
    { type: 'velhamaluca.mode.set', actor: 'participant', payload: { mode: 'bestOf3' } },
    { type: 'velhamaluca.match.next', actor: 'host', payload: {} },
  ],
  invalidCommands: [
    // The client never says who it is, which team moves or the result: only the intention.
    { type: 'velhamaluca.side.choose', actor: 'participant', payload: { side: 'Z' } },
    { type: 'velhamaluca.side.choose', actor: 'participant', payload: { side: 'X', team: 'O' } },
    { type: 'velhamaluca.move.push', actor: 'participant', payload: { edge: 'left', index: 4 } },
    {
      type: 'velhamaluca.move.push',
      actor: 'participant',
      payload: { edge: 'diagonal', index: 0 },
    },
    {
      type: 'velhamaluca.move.push',
      actor: 'participant',
      payload: { edge: 'left', index: 0, team: 'X' },
    },
    { type: 'velhamaluca.match.start', actor: 'host', payload: { first: 'X' } },
    { type: 'velhamaluca.match.restart', actor: 'host', payload: { first: 'X' } },
    { type: 'velhamaluca.mode.set', actor: 'participant', payload: { mode: 'bestOf5' } },
    { type: 'velhamaluca.match.next', actor: 'host', payload: { first: 'X' } },
  ],
};

runExperienceConformance(velhamalucaExperience, options);

// The velhamaluca also proves the other presentation mode, so a copied game passes whichever it picks.
const otherModes = (['required', 'none'] as const).filter((mode) => mode !== DISPLAY);

function withDisplay(display: PresentationDisplay) {
  const { manifest } = velhamalucaExperience;
  const { server, controller } = manifest.entrypoints;
  return {
    ...velhamalucaExperience,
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
