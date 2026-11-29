import { describe, expect, it } from 'vitest';

import { buildConfig, configFieldsFrom, initialConfigValues } from './config-form.js';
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
