import { CONFIG_EDITOR_META_KEY, configEditorName } from '../config-editor-name.js';
import { describeExperienceConfig } from '../configuration.js';
import type { ExperienceDefinition } from '../definition.js';

/**
 * Editors the configuration schema names (`x-vuoo-editor`, docs/experience-sdk.md §11.1) that `module.editors` does
 * not implement, plus any marker that is not a valid editor name. Empty when every field's editor exists.
 */
export function missingConfigEditors(
  definition: ExperienceDefinition,
  // The shape of a `ConfigEditorModule`, without its DOM types: server-side tests use this module too.
  module: { readonly editors: Readonly<Record<string, unknown>> },
): string[] {
  const schema = describeExperienceConfig(definition);
  const properties = schema.properties;
  if (typeof properties !== 'object' || properties === null) return [];
  const missing: string[] = [];
  for (const property of Object.values(properties as Record<string, unknown>)) {
    if (typeof property !== 'object' || property === null) continue;
    if (!(CONFIG_EDITOR_META_KEY in property)) continue;
    const name = configEditorName(property);
    if (name === undefined) {
      missing.push(String((property as Record<string, unknown>)[CONFIG_EDITOR_META_KEY]));
    } else if (!Object.hasOwn(module.editors, name) || typeof module.editors[name] !== 'function') {
      missing.push(name);
    }
  }
  return missing;
}
