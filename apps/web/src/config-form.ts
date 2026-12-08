// Experience configuration form (ADR-0009), built from the JSON Schema that the server generates from
// the `configurationSchema`. The checks here only avoid a round trip to the server: the server validates and
// normalises (`validateExperienceConfig`), answering INVALID_CONFIGURATION. Labels, help and option labels are keys
// of the experience catalogs (ADR-0018), resolved by `localizeConfigFields`.

import { configEditorName, configOptionLabels } from '@vuoo/experience-sdk/client';

import type { AdminTranslator } from './i18n.js';

export type ConfigFieldKind = 'integer' | 'number' | 'string' | 'enum' | 'boolean' | 'json';

export interface ConfigField {
  name: string;
  kind: ConfigFieldKind;
  required: boolean;
  label: string;
  description?: string;
  options?: readonly string[];
  /** Label of each option, by value (`x-vuoo-option-labels`, ADR-0018); an option without one shows its value. */
  optionLabels?: Readonly<Record<string, string>>;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  minLength?: number;
  maxLength?: number;
  defaultValue?: unknown;
  /**
   * Editor the experience supplies for the field (`x-vuoo-editor`, ADR-0017), mounted in place of the JSON input. Only
   * on `json` fields: the editor exchanges JSON values with the form.
   */
  editor?: string;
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
    if (Array.isArray(property.enum)) {
      const options = property.enum.map(String);
      field.options = options;
      const labels = configOptionLabels(property);
      if (labels) {
        field.optionLabels = Object.fromEntries(
          options.flatMap((option) => {
            const label = Object.hasOwn(labels, option) ? labels[option] : undefined;
            return label === undefined ? [] : [[option, label] as const];
          }),
        );
      }
    }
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
    const editor = configEditorName(property);
    if (editor !== undefined && field.kind === 'json') field.editor = editor;
    return field;
  });
}

/**
 * The fields with their texts resolved: `resolve` turns a catalog key of the experience into text in the interface
 * language and returns any other text as it is (a key the catalogs lack, or a plain label).
 */
export function localizeConfigFields(
  fields: readonly ConfigField[],
  resolve: (text: string) => string,
): ConfigField[] {
  return fields.map((field) => {
    const localized: ConfigField = { ...field, label: resolve(field.label) };
    if (field.description !== undefined) localized.description = resolve(field.description);
    if (field.optionLabels) {
      localized.optionLabels = Object.fromEntries(
        Object.entries(field.optionLabels).map(([option, label]) => [option, resolve(label)]),
      );
    }
    return localized;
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
  const { config, errors } = parseConfig(fields, values, t);
  return Object.keys(errors).length === 0 ? { ok: true, config } : { ok: false, errors };
}

/** The fields that parse now, as `buildConfig` would send them; empty and invalid fields are absent. */
export function parsedConfigValues(
  fields: readonly ConfigField[],
  values: ConfigValues,
  t: AdminTranslator,
): JsonObject {
  return parseConfig(fields, values, t).config;
}

/** The JSON a text field holds: `undefined` when it is empty or does not parse. */
export function parseJsonText(text: string): unknown {
  if (text.trim() === '') return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

function parseConfig(
  fields: readonly ConfigField[],
  values: ConfigValues,
  t: AdminTranslator,
): { config: JsonObject; errors: Record<string, string> } {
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
  return { config, errors };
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
