// The configuration field editor marker (docs/experience-sdk.md §11.1, ADR-0017, ADR-0021). Kept free of DOM types so
// the server side of the SDK can export the key.

/** JSON Schema keyword, carried from `.meta()` by `describeExperienceConfig`, that names a field's editor. */
export const CONFIG_EDITOR_META_KEY = 'x-vuoo-editor';

const EDITOR_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/**
 * The editor named by a property of the configuration JSON Schema: its `x-vuoo-editor` when it is a short identifier
 * (a letter, then up to 63 letters, digits, `_` or `-`); anything else is ignored.
 */
export function configEditorName(property: unknown): string | undefined {
  if (typeof property !== 'object' || property === null) return undefined;
  const name: unknown = (property as Record<string, unknown>)[CONFIG_EDITOR_META_KEY];
  return typeof name === 'string' && EDITOR_NAME.test(name) ? name : undefined;
}
