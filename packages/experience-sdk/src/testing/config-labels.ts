import type { Catalogs } from '@vuoo/i18n';

import { configOptionLabels } from '../config-labels.js';
import { describeExperienceConfig } from '../configuration.js';
import type { ExperienceDefinition } from '../definition.js';
import { experienceNamespace } from '@vuoo/contracts';

/**
 * Problems with the labels of the room-creation form (docs/experience-sdk.md §11, ADR-0018): every configuration field
 * needs a `title`, its `title` and `description` and the label of each enum option must be keys in the experience
 * namespace, and each key must exist in the catalog of every locale the manifest declares. Empty when all is well.
 */
export function configLabelProblems(
  definition: ExperienceDefinition,
  catalogs: Catalogs,
): string[] {
  const schema = describeExperienceConfig(definition);
  const properties = schema.properties;
  if (typeof properties !== 'object' || properties === null) return [];
  const namespace = `${experienceNamespace(definition.manifest.key)}.`;
  const problems: string[] = [];
  const check = (where: string, key: unknown) => {
    if (typeof key !== 'string') {
      problems.push(`${where}: missing`);
      return;
    }
    if (!key.startsWith(namespace)) {
      problems.push(`${where}: "${key}" is not a key in the ${namespace}* namespace`);
      return;
    }
    for (const locale of definition.manifest.locales) {
      if (catalogs[locale][key] === undefined)
        problems.push(`${where}: "${key}" missing in ${locale}`);
    }
  };
  for (const [name, raw] of Object.entries(properties as Record<string, unknown>)) {
    const property =
      typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
    check(`${name}.title`, property.title);
    if ('description' in property) check(`${name}.description`, property.description);
    if (Array.isArray(property.enum)) {
      const labels = configOptionLabels(property) ?? {};
      for (const option of property.enum)
        check(`${name}.options.${String(option)}`, labels[String(option)]);
    }
  }
  return problems;
}
