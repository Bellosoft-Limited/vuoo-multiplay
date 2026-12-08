import { validateExperienceConfig } from '@vuoo/experience-sdk';
import { configLabelProblems, runExperienceConformance } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import { catalogs } from './catalogs.js';
import { firewaterExperience, LEVEL_PLAY_COMMANDS } from './index.js';

runExperienceConformance(firewaterExperience, {
  validConfigurations: [
    {},
    { startLevel: '2', hearts: 1 },
    { startLevel: '3', hearts: 5, timeLimitSeconds: 60 },
    { startLevel: '5' },
    { timeLimitSeconds: 600 },
  ],
  invalidConfigurations: [
    { startLevel: '0' },
    { startLevel: '6' },
    // The form renders only string enums: the level is a string.
    { startLevel: 2 },
    { hearts: 0 },
    { hearts: 6 },
    { hearts: 2.5 },
    { timeLimitSeconds: 59 },
    { timeLimitSeconds: 601 },
    { timeLimitSeconds: 90.5 },
    // The room sets the locale (ADR-0011): the configuration does not carry one.
    { locale: 'en-GB' },
    { levels: [] },
    null,
  ],
  validCommands: [
    { type: 'firewater.input.set', actor: 'participant', payload: { buttons: 5, seq: 1 } },
    { type: 'firewater.level.start', actor: 'host', payload: {} },
    { type: 'firewater.level.next', actor: 'host', payload: {} },
    { type: 'firewater.level.restart', actor: 'host', payload: {} },
    ...LEVEL_PLAY_COMMANDS.map((type) => ({ type, actor: 'host' as const, payload: {} })),
  ],
  invalidCommands: [
    { type: 'firewater.input.set', actor: 'participant', payload: {} },
    { type: 'firewater.input.set', actor: 'participant', payload: { buttons: 16, seq: 1 } },
    { type: 'firewater.input.set', actor: 'participant', payload: { buttons: -1, seq: 1 } },
    { type: 'firewater.input.set', actor: 'participant', payload: { buttons: 1.5, seq: 1 } },
    { type: 'firewater.input.set', actor: 'participant', payload: { buttons: 1, seq: -1 } },
    { type: 'firewater.input.set', actor: 'participant', payload: { buttons: 1, seq: 2 ** 31 } },
    // The client never sends positions, deaths or outcomes: the server computes them.
    {
      type: 'firewater.input.set',
      actor: 'participant',
      payload: { buttons: 1, seq: 1, x: 10, y: 4 },
    },
    {
      type: 'firewater.input.set',
      actor: 'participant',
      payload: { buttons: 1, seq: 2, element: 'water' },
    },
    { type: 'firewater.level.start', actor: 'host', payload: { levelIndex: 2 } },
    { type: 'firewater.level.next', actor: 'host', payload: { levelIndex: 1 } },
    { type: 'firewater.level.restart', actor: 'host', payload: null },
    // The level is in the command's name: a play command carries nothing else.
    { type: 'firewater.level.play2', actor: 'host', payload: { levelIndex: 4 } },
  ],
});

describe('Fire x Water configuration', () => {
  it('labels every field and start level of the room-creation form with its own keys, in every locale', () => {
    expect(configLabelProblems(firewaterExperience, catalogs)).toEqual([]);
  });

  it('fills every field with its default; the time limit stays empty', () => {
    expect(validateExperienceConfig(firewaterExperience, {})).toEqual({
      ok: true,
      config: { startLevel: '1', hearts: 3 },
    });
  });
});
