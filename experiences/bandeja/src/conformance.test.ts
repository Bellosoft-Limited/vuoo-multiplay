import {
  CONFIG_EDITOR_META_KEY,
  describeExperienceConfig,
  roomHostActions,
  validateExperienceConfig,
} from '@vuoo/experience-sdk';
import {
  configLabelProblems,
  missingConfigEditors,
  runExperienceConformance,
  type ConformanceOptions,
} from '@vuoo/experience-sdk/testing';
import { describe, expect, it } from 'vitest';

import { bandejaExperience, catalogs } from './index.js';
import * as editorsModule from './ui/editors.js';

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
    { panelPreset: 'warmup', durationSec: 30, speed: 0.5 },
    { panelPreset: 'finale', obstacles: true, durationSec: 300, speed: 2, openSides: true },
    { panelPreset: 'custom', panel },
    {
      panelPreset: 'custom',
      obstacles: true,
      panel: {
        ...panel,
        bombs: [[800, 1000]],
        barriers: [[350, 760, 900]],
        movers: [[1100, 200, 700]],
      },
    },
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
    { panelPreset: 'zigzag', panel },
    // The presets of earlier versions are gone.
    { panelPreset: 'classic' },
    { obstacles: 'yes' },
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
    // Obstacles: a barrier across a hole, a moving hole over a hole; checked even with obstacles off.
    { panelPreset: 'custom', panel: { ...panel, barriers: [[480, 500, 620]] } },
    { panelPreset: 'custom', panel: { ...panel, movers: [[900, 200, 700]] } },
    // The room sets the locale (ADR-0011): the configuration does not carry one.
    { locale: 'pt-BR' },
    null,
  ],
  validCommands: [
    { type: 'bandeja.end.set', actor: 'participant', payload: { level: 1000, seq: 1 } },
    { type: 'bandeja.match.start', actor: 'host', payload: {} },
    { type: 'bandeja.match.end', actor: 'host', payload: {} },
    { type: 'bandeja.panel.play', actor: 'host', payload: { choice: 'maze' } },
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
    { type: 'bandeja.match.start', actor: 'host', payload: { durationSec: 30 } },
    { type: 'bandeja.match.end', actor: 'host', payload: null },
    // The list sends one of its panels, never a panel drawn elsewhere.
    { type: 'bandeja.panel.play', actor: 'host', payload: { choice: 'classic' } },
    { type: 'bandeja.panel.play', actor: 'host', payload: { choice: 'maze', panel: {} } },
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
      config: {
        panelPreset: 'zigzag',
        panel: null,
        obstacles: false,
        durationSec: 90,
        speed: 1,
        openSides: false,
      },
    });
  });

  it('lists the fields in the order of the form: the panel and its preview first', () => {
    const { properties = {} } = describeExperienceConfig(bandejaExperience) as {
      properties?: Record<string, unknown>;
    };
    expect(Object.keys(properties)).toEqual([
      'panelPreset',
      'panel',
      'obstacles',
      'openSides',
      'durationSec',
      'speed',
    ]);
  });

  it('has the panel editor in the editors entrypoint', () => {
    const { properties = {} } = describeExperienceConfig(bandejaExperience) as {
      properties?: Record<string, Record<string, unknown>>;
    };
    expect(properties.panel?.[CONFIG_EDITOR_META_KEY]).toBe('panel');
    expect(missingConfigEditors(bandejaExperience, editorsModule)).toEqual([]);
    expect(editorsModule.catalogs).toBe(catalogs);
  });
});

describe('Bandeja Cooperativa host actions', () => {
  const actionsOf = (configuration: unknown) =>
    Object.fromEntries(
      roomHostActions(bandejaExperience, configuration).map((action) => [
        action.command,
        action.options?.map((option) => [option.value, option.label, option.params?.name]),
      ]),
    );

  it('offers the six presets to a preset room', () => {
    const actions = actionsOf({ panelPreset: 'climb' });
    expect(Object.keys(actions)).toEqual([
      'bandeja.match.start',
      'bandeja.panel.play',
      'bandeja.match.end',
    ]);
    expect(actions['bandeja.panel.play']).toEqual(
      ['warmup', 'stroll', 'zigzag', 'climb', 'maze', 'finale'].map((name) => [
        name,
        `bandeja.config.panelPreset.option.${name}`,
        undefined,
      ]),
    );
  });

  it('adds the custom panel of a custom room, by its name when it has one', () => {
    const named = actionsOf({ panelPreset: 'custom', panel: { ...panel, name: 'Rocket' } });
    expect(named['bandeja.panel.play']?.at(-1)).toEqual([
      'custom',
      'bandeja.admin.customPanel',
      'Rocket',
    ]);
    const unnamed = actionsOf({ panelPreset: 'custom', panel });
    expect(unnamed['bandeja.panel.play']?.at(-1)).toEqual([
      'custom',
      'bandeja.config.panelPreset.option.custom',
      undefined,
    ]);
    expect(unnamed['bandeja.panel.play']).toHaveLength(7);
  });
});
