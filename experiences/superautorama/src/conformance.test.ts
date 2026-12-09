import {
  CONFIG_EDITOR_META_KEY,
  describeExperienceConfig,
  validateExperienceConfig,
} from '@vuoo/experience-sdk';
import {
  configLabelProblems,
  missingConfigEditors,
  runExperienceConformance,
} from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import { catalogs, superautoramaExperience } from './index.js';
import * as editorsModule from './ui/editors.js';

/** A wide ellipse, well inside the 1600 × 900 space: a valid custom track at 5 lanes. */
const ellipse = {
  points: Array.from({ length: 16 }, (_, i) => {
    const angle = (i / 16) * 2 * Math.PI;
    return [Math.round(800 + 600 * Math.cos(angle)), Math.round(450 + 300 * Math.sin(angle))];
  }),
};

runExperienceConformance(superautoramaExperience, {
  validConfigurations: [
    {},
    { trackPreset: 'rectangle', lanes: 1, laps: 20, difficulty: 2, throttleMode: 'analog' },
    { finish: 'all', deslotPenaltyMs: 0, difficulty: 0.5 },
    { finish: 'grace', graceMs: 120_000 },
    { trackPreset: 'custom', track: ellipse, lanes: 5 },
    {
      trackPreset: 'cup',
      cup: { rounds: [{ preset: 'rectangle' }, { name: 'Ellipse', points: ellipse.points }] },
    },
  ],
  invalidConfigurations: [
    { lanes: 0 },
    { lanes: 6 },
    { laps: 0 },
    { laps: 21 },
    { difficulty: 2.5 },
    { deslotPenaltyMs: -1 },
    { graceMs: 500 },
    { throttleMode: 'tilt' },
    { finish: 'last' },
    { trackPreset: 'moon' },
    // A pasted track is never silently ignored: only `custom` takes one, and `custom` needs one.
    { track: ellipse },
    { trackPreset: 'rectangle', track: ellipse },
    { trackPreset: 'custom' },
    // A cup needs 2–8 rounds, and only `cup` takes them.
    { trackPreset: 'cup' },
    { trackPreset: 'cup', cup: { rounds: [{ preset: 'rectangle' }] } },
    {
      trackPreset: 'cup',
      cup: { rounds: Array.from({ length: 9 }, () => ({ preset: 'rectangle' })) },
    },
    { trackPreset: 'rectangle', cup: { rounds: [{ preset: 'rectangle' }, { preset: 'classic' }] } },
    { trackPreset: 'cup', cup: { rounds: [{ preset: 'rectangle' }, { preset: 'moon' }] } },
    // A drawn round needs a name and a valid track.
    {
      trackPreset: 'cup',
      cup: { rounds: [{ preset: 'rectangle' }, { name: ' ', points: ellipse.points }] },
    },
    {
      trackPreset: 'cup',
      cup: {
        rounds: [
          { preset: 'rectangle' },
          {
            name: 'Too short',
            points: [
              [700, 400],
              [800, 400],
              [800, 500],
              [700, 500],
            ],
          },
        ],
      },
    },
    {
      trackPreset: 'custom',
      track: {
        points: [
          [100, 100],
          [800, 100],
          [800, 800],
        ],
      },
    },
    {
      trackPreset: 'custom',
      track: {
        points: [
          [100, 100],
          [1700, 100],
          [1700, 800],
          [100, 800],
        ],
      },
    },
    // The room sets the locale (ADR-0011): the configuration does not carry one.
    { locale: 'en-GB' },
    null,
  ],
  validCommands: [
    { type: 'superautorama.race.start', actor: 'host', payload: {} },
    { type: 'superautorama.throttle.set', actor: 'participant', payload: { level: 32, seq: 1 } },
    { type: 'superautorama.powerup.use', actor: 'participant', payload: {} },
    { type: 'superautorama.race.abort', actor: 'host', payload: {} },
    { type: 'superautorama.cup.end', actor: 'host', payload: {} },
  ],
  invalidCommands: [
    { type: 'superautorama.throttle.set', actor: 'participant', payload: {} },
    { type: 'superautorama.throttle.set', actor: 'participant', payload: { level: 33, seq: 1 } },
    { type: 'superautorama.throttle.set', actor: 'participant', payload: { level: -1, seq: 1 } },
    { type: 'superautorama.throttle.set', actor: 'participant', payload: { level: 2.5, seq: 1 } },
    { type: 'superautorama.throttle.set', actor: 'participant', payload: { level: 4, seq: -1 } },
    // The client never sends positions, speeds or outcomes: the server computes them.
    {
      type: 'superautorama.throttle.set',
      actor: 'participant',
      payload: { level: 32, seq: 2, score: 100 },
    },
    {
      type: 'superautorama.throttle.set',
      actor: 'participant',
      payload: { level: 32, seq: 3, s: 1200, v: 600 },
    },
    // A power-up is aimed by the server, never by the phone.
    { type: 'superautorama.powerup.use', actor: 'participant', payload: { targetLane: 2 } },
    { type: 'superautorama.race.start', actor: 'host', payload: { laps: 3 } },
    { type: 'superautorama.race.abort', actor: 'host', payload: null },
    { type: 'superautorama.cup.end', actor: 'host', payload: { round: 2 } },
  ],
});

describe('Super Autorama configuration', () => {
  it('labels every setting of the room-creation form with its own keys, in every locale', () => {
    expect(configLabelProblems(superautoramaExperience, catalogs)).toEqual([]);
  });

  it('fills every field with its default', () => {
    expect(validateExperienceConfig(superautoramaExperience, {})).toEqual({
      ok: true,
      config: {
        trackPreset: 'classic',
        lanes: 5,
        mode: 'laps',
        laps: 7,
        difficulty: 1,
        deslotPenaltyMs: 2000,
        throttleMode: 'hold',
        finish: 'grace',
        graceMs: 15_000,
        powerUps: false,
      },
    });
  });

  it('has an editor in the editors entrypoint for every field that names one', () => {
    const { properties = {} } = describeExperienceConfig(superautoramaExperience) as {
      properties?: Record<string, Record<string, unknown>>;
    };
    expect(properties.track?.[CONFIG_EDITOR_META_KEY]).toBe('track');
    expect(properties.cup?.[CONFIG_EDITOR_META_KEY]).toBe('cup');
    expect(missingConfigEditors(superautoramaExperience, editorsModule)).toEqual([]);
    expect(editorsModule.catalogs).toBe(catalogs);
  });
});
