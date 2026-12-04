import { validateExperienceConfig } from '@vuoo/experience-sdk';
import { configLabelProblems, runExperienceConformance } from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import { catalogs, typeshotExperience } from './index.js';

const sixteenKeys = Array.from({ length: 16 }, (_, index) => ({ key: 'a', at: index * 100 }));

runExperienceConformance(typeshotExperience, {
  validConfigurations: [{}, { wordsPerGame: 10, lateToleranceMs: 1500 }],
  invalidConfigurations: [{ locale: 'pt-BR' }, { wordsPerGame: 0 }, { lateToleranceMs: 100 }, null],
  // Sent in this order by a fresh participant right after START: the round starts, a key during the
  // countdown is accepted (and ignored by the simulation), and the host reset ends every round so
  // the private state is stable across the disconnect/reconnect check of QA-S08.
  validCommands: [
    { type: 'typeshot.game.start', actor: 'participant', payload: {} },
    { type: 'typeshot.keys.typed', actor: 'participant', payload: { keys: [{ key: 'a', at: 0 }] } },
    { type: 'typeshot.round.reset', actor: 'host', payload: {} },
  ],
  invalidCommands: [
    { type: 'typeshot.keys.typed', actor: 'participant', payload: { keys: [] } },
    {
      type: 'typeshot.keys.typed',
      actor: 'participant',
      payload: { keys: [...sixteenKeys, { key: 'a', at: 1600 }] },
    },
    {
      type: 'typeshot.keys.typed',
      actor: 'participant',
      payload: { keys: [{ key: 'ab', at: 0 }] },
    },
    { type: 'typeshot.keys.typed', actor: 'participant', payload: { keys: [{ key: '1', at: 0 }] } },
    {
      type: 'typeshot.keys.typed',
      actor: 'participant',
      payload: { keys: [{ key: 'a', at: -1 }] },
    },
    {
      type: 'typeshot.keys.typed',
      actor: 'participant',
      payload: {
        keys: [
          { key: 'a', at: 10 },
          { key: 'b', at: 10 },
        ],
      },
    },
    // The client never sends score, outcome or anything beyond its keystrokes.
    {
      type: 'typeshot.keys.typed',
      actor: 'participant',
      payload: { keys: [{ key: 'a', at: 0 }], score: 100 },
    },
    { type: 'typeshot.round.reset', actor: 'host', payload: { roundNumber: 2 } },
  ],
});

describe('TypeShot configuration', () => {
  it('labels every setting of the room-creation form with its own keys, in every locale', () => {
    expect(configLabelProblems(typeshotExperience, catalogs)).toEqual([]);
  });

  it('defaults to pt-BR, 20 words and 3 s of late tolerance', () => {
    expect(validateExperienceConfig(typeshotExperience, {})).toEqual({
      ok: true,
      config: { wordsPerGame: 20, lateToleranceMs: 3000 },
    });
  });
});
