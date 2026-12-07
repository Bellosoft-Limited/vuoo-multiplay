import { validateExperienceConfig } from '@vuoo/experience-sdk';
import { configLabelProblems, runExperienceConformance } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import { catalogs, stacklesExperience } from './index.js';

runExperienceConformance(stacklesExperience, {
  validConfigurations: [{}, { playersOnStage: 4 }],
  invalidConfigurations: [
    { playersOnStage: 1 },
    { playersOnStage: 9 },
    // The room sets the locale (ADR-0011): the configuration no longer carries one.
    { locale: 'en-GB' },
    { rounds: 3 },
    null,
  ],
  validCommands: [
    { type: 'stackles.input.set', actor: 'participant', payload: { buttons: 5, seq: 1 } },
    { type: 'stackles.level.start', actor: 'host', payload: {} },
    { type: 'stackles.level.reset', actor: 'host', payload: {} },
  ],
  invalidCommands: [
    { type: 'stackles.input.set', actor: 'participant', payload: {} },
    { type: 'stackles.input.set', actor: 'participant', payload: { buttons: 16, seq: 1 } },
    { type: 'stackles.input.set', actor: 'participant', payload: { buttons: 1, seq: -1 } },
    // The client never sends positions or outcomes: the server computes them.
    {
      type: 'stackles.input.set',
      actor: 'participant',
      payload: { buttons: 1, seq: 1, x: 10, y: 4 },
    },
    { type: 'stackles.level.start', actor: 'host', payload: { level: 3 } },
    { type: 'stackles.level.reset', actor: 'host', payload: null },
  ],
});

describe('Stackles configuration', () => {
  it('labels every setting of the room-creation form with its own keys, in every locale', () => {
    expect(configLabelProblems(stacklesExperience, catalogs)).toEqual([]);
  });

  it('defaults to 8 players on stage', () => {
    expect(validateExperienceConfig(stacklesExperience, {})).toEqual({
      ok: true,
      config: { playersOnStage: 8 },
    });
  });
});
