import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { CONFIG_OPTION_LABELS_META_KEY, configOptionLabels } from './config-labels.js';
import type { ExperienceDefinition } from './definition.js';
import { configLabelProblems } from './testing/config-labels.js';

/** Only what `configLabelProblems` reads: the key, the locales and the schema. */
const definition = (schema: z.ZodType) =>
  ({
    manifest: { key: 'vuoo.fixture', locales: ['en-GB', 'pt-BR'] },
    configurationSchema: schema,
  }) as unknown as ExperienceDefinition;

const both = (catalog: Record<string, string>) => ({ 'en-GB': catalog, 'pt-BR': catalog });

describe('configuration form labels (ADR-0018)', () => {
  it('reads the option labels of a property, keeping only strings', () => {
    expect(configOptionLabels({ [CONFIG_OPTION_LABELS_META_KEY]: { a: 'x.a', b: 3 } })).toEqual({
      a: 'x.a',
    });
    expect(configOptionLabels({ [CONFIG_OPTION_LABELS_META_KEY]: ['x.a'] })).toBeUndefined();
    expect(configOptionLabels({})).toBeUndefined();
    expect(configOptionLabels(null)).toBeUndefined();
  });

  it('finds nothing wrong when every text is a key of the experience in every locale', () => {
    const schema = z.strictObject({
      mode: z
        .enum(['slow', 'fast'])
        .default('slow')
        .meta({
          title: 'fixture.config.mode.title',
          description: 'fixture.config.mode.description',
          [CONFIG_OPTION_LABELS_META_KEY]: {
            slow: 'fixture.config.mode.option.slow',
            fast: 'fixture.config.mode.option.fast',
          },
        }),
    });
    const catalog = {
      'fixture.config.mode.title': 'Mode',
      'fixture.config.mode.description': 'How fast.',
      'fixture.config.mode.option.slow': 'Slow',
      'fixture.config.mode.option.fast': 'Fast',
    };
    expect(configLabelProblems(definition(schema), both(catalog))).toEqual([]);
  });

  it('reports a missing title, plain text, keys of another namespace, missing keys and unlabelled options', () => {
    const schema = z.strictObject({
      rounds: z.int().default(3),
      speed: z.int().default(1).meta({ title: 'Speed', description: 'typeshot.config.speed' }),
      mode: z
        .enum(['slow', 'fast'])
        .default('slow')
        .meta({
          title: 'fixture.config.mode.title',
          [CONFIG_OPTION_LABELS_META_KEY]: { slow: 'fixture.config.mode.option.slow' },
        }),
    });
    const catalogs = {
      'en-GB': {
        'fixture.config.mode.title': 'Mode',
        'fixture.config.mode.option.slow': 'Slow',
      },
      'pt-BR': { 'fixture.config.mode.title': 'Modo' },
    };
    expect(configLabelProblems(definition(schema), catalogs)).toEqual([
      'rounds.title: missing',
      'speed.title: "Speed" is not a key in the fixture.* namespace',
      'speed.description: "typeshot.config.speed" is not a key in the fixture.* namespace',
      'mode.options.slow: "fixture.config.mode.option.slow" missing in pt-BR',
      'mode.options.fast: missing',
    ]);
  });
});
