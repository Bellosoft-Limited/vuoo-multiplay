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

import { catalogs } from './catalogs.js';
import { roomHostActions } from '@vuoo/experience-sdk';

import { BUILT_IN_LEVELS, firewaterExperience } from './index.js';
import * as editorsModule from './ui/editors.js';

/** A custom level: a built-in layout with a name of its own. */
const custom = (index: number, name = `Level ${String(index + 1)}`) => ({
  ...structuredClone(BUILT_IN_LEVELS[index]),
  name,
});

runExperienceConformance(firewaterExperience, {
  validConfigurations: [
    {},
    { customLevels: [] },
    { customLevels: [custom(0)] },
    { customLevels: [custom(4), custom(1), custom(2)] },
    { customLevels: [0, 1, 2, 3, 4].map((index) => custom(index)) },
  ],
  invalidConfigurations: [
    // The level the room opens on, the hearts and the time limit are the host's, in Game controls.
    { startLevel: '2' },
    { hearts: 3 },
    { timeLimitSeconds: 60 },
    // The room sets the locale (ADR-0011): the configuration does not carry one.
    { locale: 'en-GB' },
    { levels: [] },
    // There is no choice of level set: every room has the built-in levels.
    { levelSet: 'custom' },
    { customLevels: [0, 1, 2, 3, 4, 0].map((index) => custom(index)) },
    // Every custom level has a name of 1 to 40 characters and passes the level rules.
    { customLevels: [{ ...custom(0), name: '  ' }] },
    { customLevels: [custom(0, 'x'.repeat(41))] },
    { customLevels: [{ ...structuredClone(BUILT_IN_LEVELS[0]) }] },
    { customLevels: [{ ...custom(0), spawns: { fire: [0, 0], water: [4, 15] } }] },
    null,
  ],
  validCommands: [
    { type: 'firewater.input.set', actor: 'participant', payload: { buttons: 5, seq: 1 } },
    { type: 'firewater.level.start', actor: 'host', payload: {} },
    { type: 'firewater.level.pause', actor: 'host', payload: {} },
    { type: 'firewater.level.resume', actor: 'host', payload: {} },
    { type: 'firewater.level.restart', actor: 'host', payload: {} },
    { type: 'firewater.level.play', actor: 'host', payload: { choice: '1' } },
    { type: 'firewater.level.play', actor: 'host', payload: { choice: '15' } },
    { type: 'firewater.hearts.set', actor: 'host', payload: { choice: '1' } },
    { type: 'firewater.hearts.set', actor: 'host', payload: { choice: '5' } },
    { type: 'firewater.time.set', actor: 'host', payload: { choice: '60' } },
    { type: 'firewater.time.set', actor: 'host', payload: { choice: '600' } },
    { type: 'firewater.respawn.set', actor: 'host', payload: { choice: 'start' } },
    { type: 'firewater.respawn.set', actor: 'host', payload: { choice: 'safe-spot' } },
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
    { type: 'firewater.hearts.set', actor: 'host', payload: { choice: '0' } },
    { type: 'firewater.hearts.set', actor: 'host', payload: { choice: 3 } },
    // Every level plays with the room's limit: there is no "each level's own".
    { type: 'firewater.time.set', actor: 'host', payload: { choice: 'level' } },
    { type: 'firewater.time.set', actor: 'host', payload: { choice: '59' } },
    { type: 'firewater.time.set', actor: 'host', payload: { choice: '601' } },
    { type: 'firewater.time.set', actor: 'host', payload: { choice: '090' } },
    { type: 'firewater.time.set', actor: 'host', payload: { choice: 90 } },
    // Respawn takes one of its two places, as the list writes it.
    { type: 'firewater.respawn.set', actor: 'host', payload: { choice: 'checkpoint' } },
    { type: 'firewater.respawn.set', actor: 'host', payload: {} },
    { type: 'firewater.level.pause', actor: 'host', payload: { seconds: 30 } },
    { type: 'firewater.level.resume', actor: 'host', payload: { now: true } },
    { type: 'firewater.level.restart', actor: 'host', payload: null },
    // Play level carries the level chosen in its list, as the start level writes it, and nothing else.
    { type: 'firewater.level.play', actor: 'host', payload: {} },
    { type: 'firewater.level.play', actor: 'host', payload: { choice: '16' } },
    { type: 'firewater.level.play', actor: 'host', payload: { choice: 2 } },
    { type: 'firewater.level.play', actor: 'host', payload: { choice: '2', levelIndex: 4 } },
    { type: 'firewater.level.play2', actor: 'host', payload: {} },
  ],
});

describe('Fire x Water configuration', () => {
  it('refuses a custom level that breaks a level rule, with the path of what is wrong', () => {
    const broken = { ...custom(0), movers: [], spawns: { fire: [0, 0], water: [4, 15] } };
    const result = validateExperienceConfig(firewaterExperience, {
      customLevels: [custom(1), broken],
    });
    expect(result).toMatchObject({ ok: false, code: 'INVALID_CONFIGURATION' });
    expect(result.ok ? [] : result.fields).toContain('customLevels.1.spawns.fire');
  });

  it('labels every field and start level of the room-creation form with its own keys, in every locale', () => {
    expect(configLabelProblems(firewaterExperience, catalogs)).toEqual([]);
  });

  it('has the level editor in the editors entrypoint for the custom levels field', () => {
    const { properties = {} } = describeExperienceConfig(firewaterExperience) as {
      properties?: Record<string, Record<string, unknown>>;
    };
    expect(properties.customLevels?.[CONFIG_EDITOR_META_KEY]).toBe('levels');
    expect(missingConfigEditors(firewaterExperience, editorsModule)).toEqual([]);
    expect(editorsModule.catalogs).toBe(catalogs);
  });

  it('offers Play level with the room’s levels: the built-in ones by name, then its own under their names', () => {
    const play = (configuration: unknown) => {
      const result = validateExperienceConfig(firewaterExperience, configuration);
      if (!result.ok) throw new Error('invalid configuration');
      return roomHostActions(firewaterExperience, result.config).find(
        (action) => action.command === 'firewater.level.play',
      );
    };
    expect(play({})?.options).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((number) => ({
        value: String(number),
        label: `firewater.config.startLevel.option.${String(number)}`,
      })),
    );
    const withOwn = play({ customLevels: [custom(2, 'Lava Leap')] });
    // The list shows the level being played: the public state's `levelNumber` is the value of its option.
    expect(withOwn?.choice).toEqual({
      label: 'firewater.admin.chooseLevel',
      current: 'levelNumber',
      immediate: true,
    });
    expect(withOwn?.options).toHaveLength(11);
    expect(withOwn?.options?.[10]).toEqual({
      value: '11',
      label: 'firewater.level.title',
      params: { number: 11, name: 'Lava Leap' },
    });
  });

  it('needs no field: a room without levels of its own plays the built-in ones', () => {
    expect(validateExperienceConfig(firewaterExperience, {})).toEqual({ ok: true, config: {} });
  });
});
