import { validateExperienceConfig } from '@vuoo/experience-sdk';
import {
  configLabelProblems,
  runExperienceConformance,
  type ConformanceOptions,
} from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import { bandejaExperience, catalogs } from './index.js';

/** The GDD §6 example: a valid custom panel. */
const panel = {
  holeRadius: 30,
  holes: [
    [250, 380],
    [700, 420],
    [480, 560],
    [180, 700],
    [820, 760],
    [500, 900],
  ],
  targets: [1, 3, 5],
};

const options: ConformanceOptions = {
  validConfigurations: [
    {},
    { panelPreset: 'easy', durationSec: 30, speed: 0.5 },
    { panelPreset: 'hard', durationSec: 300, speed: 2, openSides: true },
    { panelPreset: 'custom', panel },
  ],
  invalidConfigurations: [
    { durationSec: 29 },
    { durationSec: 301 },
    { durationSec: 90.5 },
    { speed: 0.4 },
    { speed: 2.1 },
    { openSides: 'yes' },
    { panelPreset: 'moon' },
    // A pasted panel is never silently ignored: only `custom` takes one, and `custom` needs one.
    { panel },
    { panelPreset: 'classic', panel },
    { panelPreset: 'custom' },
    // Structure: a hole outside the space, a fractional coordinate, no targets.
    { panelPreset: 'custom', panel: { ...panel, holes: [[1200, 500]] } },
    { panelPreset: 'custom', panel: { ...panel, holes: [[500.5, 500]] } },
    { panelPreset: 'custom', panel: { ...panel, targets: [] } },
    // Geometry (`validatePanel`): overlapping holes, a hole in the bottom band, a target naming no hole.
    {
      panelPreset: 'custom',
      panel: {
        ...panel,
        holes: [
          [500, 500],
          [540, 500],
        ],
        targets: [0],
      },
    },
    { panelPreset: 'custom', panel: { ...panel, holes: [[500, 250]], targets: [0] } },
    { panelPreset: 'custom', panel: { ...panel, targets: [9] } },
    // The room sets the locale (ADR-0011): the configuration does not carry one.
    { locale: 'pt-BR' },
    null,
  ],
  validCommands: [
    { type: 'bandeja.end.set', actor: 'participant', payload: { level: 1000, seq: 1 } },
    { type: 'bandeja.ready.set', actor: 'participant', payload: { ready: true } },
    { type: 'bandeja.match.start', actor: 'host', payload: {} },
    { type: 'bandeja.match.end', actor: 'host', payload: {} },
  ],
  invalidCommands: [
    { type: 'bandeja.end.set', actor: 'participant', payload: {} },
    { type: 'bandeja.end.set', actor: 'participant', payload: { level: 1001, seq: 1 } },
    { type: 'bandeja.end.set', actor: 'participant', payload: { level: -1, seq: 1 } },
    { type: 'bandeja.end.set', actor: 'participant', payload: { level: 2.5, seq: 1 } },
    { type: 'bandeja.end.set', actor: 'participant', payload: { level: 4, seq: -1 } },
    // The phone sends only the height it asks for: never positions, the ball or a score.
    {
      type: 'bandeja.end.set',
      actor: 'participant',
      payload: { level: 500, seq: 2, height: 600 },
    },
    { type: 'bandeja.end.set', actor: 'participant', payload: { level: 500, seq: 3, score: 8 } },
    { type: 'bandeja.ready.set', actor: 'participant', payload: { ready: 'yes' } },
    { type: 'bandeja.ready.set', actor: 'participant', payload: {} },
    { type: 'bandeja.match.start', actor: 'host', payload: { durationSec: 30 } },
    { type: 'bandeja.match.end', actor: 'host', payload: null },
  ],
};

runExperienceConformance(bandejaExperience, options);

describe('Bandeja Cooperativa configuration', () => {
  it('labels every setting of the room-creation form with its own keys, in every locale', () => {
    expect(configLabelProblems(bandejaExperience, catalogs)).toEqual([]);
  });

  it('fills every field with its default', () => {
    expect(validateExperienceConfig(bandejaExperience, {})).toEqual({
      ok: true,
      config: { panelPreset: 'classic', durationSec: 90, speed: 1, openSides: false },
    });
  });
});
