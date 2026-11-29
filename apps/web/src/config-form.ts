// Experience configuration form (ADR-0009), built from the JSON Schema that the server generates from
// the `configurationSchema`. The checks here only avoid a round trip to the server: the server validates and
// normalises (`validateExperienceConfig`), answering INVALID_CONFIGURATION.

import type { AdminTranslator } from './i18n.js';

export type ConfigFieldKind = 'integer' | 'number' | 'string' | 'enum' | 'boolean' | 'json';

export interface ConfigField {
  name: string;
  kind: ConfigFieldKind;
  required: boolean;
  label: string;
  description?: string;
  options?: readonly string[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minLength?: number;
  maxLength?: number;
  defaultValue?: unknown;
}

export type ConfigValues = Record<string, string | boolean>;

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const numberOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

/** Fields of the object schema. A type the form does not know becomes a free JSON field. */
export function configFieldsFrom(schema: JsonObject): ConfigField[] {
  const properties = isObject(schema.properties) ? schema.properties : {};
  const required = new Set(
    Array.isArray(schema.required) ? schema.required.filter((v) => typeof v === 'string') : [],
  );
  return Object.entries(properties).map(([name, raw]) => {
    const property = isObject(raw) ? raw : {};
    const field: ConfigField = {
      name,
      kind: kindOf(property),
      required: required.has(name),
      label: typeof property.title === 'string' ? property.title : name,
    };
    if (typeof property.description === 'string') field.description = property.description;
    if (Array.isArray(property.enum)) field.options = property.enum.map(String);
    for (const key of [
      'minimum',
      'maximum',
      'exclusiveMinimum',
      'exclusiveMaximum',
      'minLength',
      'maxLength',
    ] as const) {
      const value = numberOf(property[key]);
      if (value !== undefined) field[key] = value;
    }
    if ('default' in property) field.defaultValue = property.default;
    return field;
  });
}

function kindOf(property: JsonObject): ConfigFieldKind {
  if (Array.isArray(property.enum) && property.enum.every((v) => typeof v === 'string')) {
    return 'enum';
  }
  switch (property.type) {
    case 'integer':
      return 'integer';
    case 'number':
      return 'number';
    case 'string':
      return 'string';
    case 'boolean':
      return 'boolean';
    default:
      return 'json';
  }
}

/** Initial values: the default declared by the experience, or empty (the server applies the default). */
export function initialConfigValues(fields: readonly ConfigField[]): ConfigValues {
  const values: ConfigValues = {};
  for (const field of fields) {
    const value = field.defaultValue;
    if (field.kind === 'boolean') values[field.name] = value === true;
    else if (value === undefined) values[field.name] = '';
    else if (typeof value === 'string') values[field.name] = value;
    else values[field.name] = JSON.stringify(value);
  }
  return values;
}

export type ConfigBuild =
  { ok: true; config: JsonObject } | { ok: false; errors: Record<string, string> };

/** Converts the form values into the configuration sent as `experienceConfig`. */
export function buildConfig(
  fields: readonly ConfigField[],
  values: ConfigValues,
  t: AdminTranslator,
): ConfigBuild {
  const config: JsonObject = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const raw = values[field.name];
    if (field.kind === 'boolean') {
      config[field.name] = raw === true;
      continue;
    }
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (text === '') {
      if (field.required) errors[field.name] = t('admin.config.error.required');
      continue;
    }
    const result = parseField(field, text, t);
    if (result.ok) config[field.name] = result.value;
    else errors[field.name] = result.error;
  }
  return Object.keys(errors).length === 0 ? { ok: true, config } : { ok: false, errors };
}

function parseField(
  field: ConfigField,
  text: string,
  t: AdminTranslator,
): { ok: true; value: unknown } | { ok: false; error: string } {
  switch (field.kind) {
    case 'integer':
    case 'number': {
      const value = Number(text.replace(',', '.'));
      if (!Number.isFinite(value)) return { ok: false, error: t('admin.config.error.number') };
      if (field.kind === 'integer' && !Number.isInteger(value)) {
        return { ok: false, error: t('admin.config.error.integer') };
      }
      const range = rangeError(field, value, t);
      return range ? { ok: false, error: range } : { ok: true, value };
    }
    case 'enum':
      return field.options?.includes(text)
        ? { ok: true, value: text }
        : { ok: false, error: t('admin.config.error.option') };
    case 'string':
      if (field.minLength !== undefined && text.length < field.minLength) {
        return { ok: false, error: t('admin.config.error.minLength', { min: field.minLength }) };
      }
      if (field.maxLength !== undefined && text.length > field.maxLength) {
        return { ok: false, error: t('admin.config.error.maxLength', { max: field.maxLength }) };
      }
      return { ok: true, value: text };
    case 'boolean':
    case 'json':
      try {
        return { ok: true, value: JSON.parse(text) as unknown };
      } catch {
        return { ok: false, error: t('admin.config.error.json') };
      }
  }
}

function rangeError(field: ConfigField, value: number, t: AdminTranslator): string | undefined {
  if (field.minimum !== undefined && value < field.minimum) {
    return t('admin.config.error.min', { min: field.minimum });
  }
  if (field.exclusiveMinimum !== undefined && value <= field.exclusiveMinimum) {
    return t('admin.config.error.greaterThan', { min: field.exclusiveMinimum });
  }
  if (field.maximum !== undefined && value > field.maximum) {
    return t('admin.config.error.max', { max: field.maximum });
  }
  if (field.exclusiveMaximum !== undefined && value >= field.exclusiveMaximum) {
    return t('admin.config.error.lessThan', { max: field.exclusiveMaximum });
  }
  return undefined;
}
