import { describe, expect, it } from 'vitest';

import {
  buildConfig,
  configFieldsFrom,
  initialConfigValues,
  localizeConfigFields,
  parsedConfigValues,
  parseJsonText,
} from './config-form.js';
import { createAdminTranslator } from './i18n.js';

// Configuration form built from the experience's JSON Schema (ADR-0009).

const sampleSchema = {
  type: 'object',
  properties: {
    startingBalance: { default: 200, type: 'integer', exclusiveMinimum: 0, maximum: 1_000_000 },
    stakePerDie: { default: 40, type: 'integer', exclusiveMinimum: 0, maximum: 1_000_000 },
  },
  additionalProperties: false,
};

describe('configFieldsFrom', () => {
  it('reads the type, limits and default of each field', () => {
    expect(configFieldsFrom(sampleSchema)).toEqual([
      expect.objectContaining({
        name: 'startingBalance',
        kind: 'integer',
        required: false,
        exclusiveMinimum: 0,
        maximum: 1_000_000,
        defaultValue: 200,
      }),
      expect.objectContaining({ name: 'stakePerDie', kind: 'integer', defaultValue: 40 }),
    ]);
  });

  it('recognises text, options, boolean and falls back to free JSON for the rest', () => {
    const fields = configFieldsFrom({
      properties: {
        title: { type: 'string', title: 'Title', minLength: 2 },
        mode: { type: 'string', enum: ['fast', 'slow'] },
        sound: { type: 'boolean', default: true },
        when: {},
      },
      required: ['mode'],
    });
    expect(fields.map((f) => [f.name, f.kind, f.required, f.label])).toEqual([
      ['title', 'string', false, 'Title'],
      ['mode', 'enum', true, 'mode'],
      ['sound', 'boolean', false, 'sound'],
      ['when', 'json', false, 'when'],
    ]);
  });

  it('reads the editor a field names in x-vuoo-editor, but not a checkbox; ignores an unsafe one (ADR-0017, ADR-0021)', () => {
    const fields = configFieldsFrom({
      properties: {
        track: { type: 'object', 'x-vuoo-editor': 'track' },
        laps: { type: 'integer', 'x-vuoo-editor': 'laps-picker' },
        start: { type: 'string', enum: ['1', '2'], 'x-vuoo-editor': 'start' },
        ghost: { type: 'boolean', 'x-vuoo-editor': 'ghost' },
        bad: { type: 'object', 'x-vuoo-editor': '<img src=x>' },
        odd: { type: 'object', 'x-vuoo-editor': { name: 'track' } },
        plain: { type: 'object' },
      },
    });
    expect(fields.map((f) => [f.name, f.kind, f.editor])).toEqual([
      ['track', 'json', 'track'],
      ['laps', 'integer', 'laps-picker'],
      ['start', 'enum', 'start'],
      ['ghost', 'boolean', undefined],
      ['bad', 'json', undefined],
      ['odd', 'json', undefined],
      ['plain', 'json', undefined],
    ]);
    expect(fields[3]).not.toHaveProperty('editor');
    expect(fields[4]).not.toHaveProperty('editor');
  });

  it('a schema without properties generates no fields', () => {
    expect(configFieldsFrom({ type: 'object' })).toEqual([]);
  });
});

describe('buildConfig', () => {
  const fields = configFieldsFrom(sampleSchema);
  const t = createAdminTranslator('en-GB');

  it('starts with the defaults and returns them as numbers', () => {
    const values = initialConfigValues(fields);
    expect(values).toEqual({ startingBalance: '200', stakePerDie: '40' });
    expect(buildConfig(fields, values, t)).toEqual({
      ok: true,
      config: { startingBalance: 200, stakePerDie: 40 },
    });
  });

  it('omits an empty optional field: the server applies the default', () => {
    expect(buildConfig(fields, { startingBalance: ' ', stakePerDie: '10' }, t)).toEqual({
      ok: true,
      config: { stakePerDie: 10 },
    });
  });

  it.each([
    ['text', 'abc', 'Enter a number.'],
    ['a decimal in an integer field', '1.5', 'Enter a whole number.'],
    ['zero with an exclusive minimum', '0', 'Must be greater than 0.'],
    ['above the maximum', '1000001', 'Maximum: 1,000,000.'],
  ])('refuses %s', (_caso, value, message) => {
    expect(buildConfig(fields, { startingBalance: value, stakePerDie: '40' }, t)).toEqual({
      ok: false,
      errors: { startingBalance: message },
    });
  });

  it('formats numbers for the locale and differs between locales', () => {
    const input = { startingBalance: '1000001', stakePerDie: '0' };
    const pt = createAdminTranslator('pt-BR');
    const en = buildConfig(fields, input, t);
    const local = buildConfig(fields, input, pt);
    expect(en).toEqual({
      ok: false,
      errors: { startingBalance: 'Maximum: 1,000,000.', stakePerDie: 'Must be greater than 0.' },
    });
    expect(local).toMatchObject({ ok: false });
    expect(local).not.toEqual(en);
    expect(JSON.stringify(local)).toContain('1.000.000');
  });

  it('checks required, options, size and JSON', () => {
    const others = configFieldsFrom({
      properties: {
        title: { type: 'string', minLength: 2 },
        mode: { type: 'string', enum: ['fast', 'slow'] },
        sound: { type: 'boolean' },
        extra: {},
      },
      required: ['mode'],
    });
    expect(buildConfig(others, { title: 'a', mode: '', sound: false, extra: '{' }, t)).toEqual({
      ok: false,
      errors: {
        title: 'Use at least 2 characters.',
        mode: 'Required field.',
        extra: 'Invalid JSON.',
      },
    });
    expect(
      buildConfig(others, { title: 'ok', mode: 'slow', sound: true, extra: '[1]' }, t),
    ).toEqual({
      ok: true,
      config: { title: 'ok', mode: 'slow', sound: true, extra: [1] },
    });
  });
});

describe('parsedConfigValues and parseJsonText (ADR-0017)', () => {
  const t = createAdminTranslator('en-GB');

  it('returns only the fields that parse now', () => {
    const fields = configFieldsFrom({
      properties: {
        laps: { type: 'integer', minimum: 1 },
        mode: { type: 'string', enum: ['fast', 'slow'] },
        sound: { type: 'boolean' },
        track: {},
        note: { type: 'string' },
      },
      required: ['mode'],
    });
    expect(
      parsedConfigValues(
        fields,
        { laps: '0', mode: 'fast', sound: true, track: '{"a":1}', note: '' },
        t,
      ),
    ).toEqual({ mode: 'fast', sound: true, track: { a: 1 } });
  });

  it('parses JSON text, undefined when empty or invalid', () => {
    expect(parseJsonText('{"points":[1,2]}')).toEqual({ points: [1, 2] });
    expect(parseJsonText('null')).toBeNull();
    expect(parseJsonText('  ')).toBeUndefined();
    expect(parseJsonText('{')).toBeUndefined();
  });
});

describe('configuration form texts (ADR-0018)', () => {
  const schema = {
    type: 'object',
    properties: {
      mode: {
        type: 'string',
        enum: ['slow', 'fast', 'warp'],
        title: 'fixture.config.mode.title',
        description: 'fixture.config.mode.description',
        'x-vuoo-option-labels': {
          slow: 'fixture.config.mode.option.slow',
          fast: 'fixture.config.mode.option.fast',
          gone: 'fixture.config.mode.option.gone',
          constructor: 4,
        },
      },
      rounds: { type: 'integer', title: 'Rounds' },
    },
  };
  const catalog: Record<string, string> = {
    'fixture.config.mode.title': 'Mode',
    'fixture.config.mode.description': 'How fast.',
    'fixture.config.mode.option.slow': 'Slow',
  };
  const resolve = (text: string) => catalog[text] ?? text;

  it('reads the option labels of the options the field has, and nothing else', () => {
    const [mode] = configFieldsFrom(schema);
    expect(mode?.optionLabels).toEqual({
      slow: 'fixture.config.mode.option.slow',
      fast: 'fixture.config.mode.option.fast',
    });
  });

  it('resolves labels, help and option labels, keeping any other text as it is', () => {
    const [mode, rounds] = localizeConfigFields(configFieldsFrom(schema), resolve);
    expect(mode).toMatchObject({
      label: 'Mode',
      description: 'How fast.',
      // A key the catalogs lack stays as it is; an option without a label has none (the form shows its value).
      optionLabels: { slow: 'Slow', fast: 'fixture.config.mode.option.fast' },
    });
    expect(mode?.optionLabels).not.toHaveProperty('warp');
    // A plain label (an experience that has no keys) is unchanged.
    expect(rounds).toMatchObject({ label: 'Rounds' });
    expect(rounds).not.toHaveProperty('description');
  });
});
