// Labels of the room-creation form (docs/experience-sdk.md §11, ADR-0018). The `title` and `description` of each
// configuration field, and the labels of an enum field's options, are keys of the experience catalogs; the admin app
// resolves them in its interface language. Kept free of DOM types so the server side of the SDK can export them.

/** JSON Schema keyword, carried from `.meta()` by `describeExperienceConfig`: the label of each option, by value. */
export const CONFIG_OPTION_LABELS_META_KEY = 'x-vuoo-option-labels';

/** The option labels of a property of the configuration JSON Schema: string labels by option value, or `undefined`. */
export function configOptionLabels(
  property: unknown,
): Readonly<Record<string, string>> | undefined {
  if (typeof property !== 'object' || property === null) return undefined;
  const labels: unknown = (property as Record<string, unknown>)[CONFIG_OPTION_LABELS_META_KEY];
  if (typeof labels !== 'object' || labels === null || Array.isArray(labels)) return undefined;
  const result: Record<string, string> = {};
  for (const [value, label] of Object.entries(labels)) {
    if (typeof label === 'string') result[value] = label;
  }
  return result;
}
