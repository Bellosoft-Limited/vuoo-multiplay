import { experienceNamespace } from '@vuoo/contracts';

import {
  validateExperienceDefinition,
  type DefinitionValidationOptions,
  type ExperienceDefinition,
} from './definition.js';

/** Server startup error: a wrongly declared experience is never loaded. */
export class ExperienceDefinitionError extends Error {
  readonly key: string;
  readonly code:
    | 'INVALID_MANIFEST'
    | 'INVALID_COMMANDS'
    | 'INVALID_EVENTS'
    | 'INVALID_CAPABILITIES'
    | 'UNSUPPORTED_SDK_VERSION'
    | 'UNSUPPORTED_CAPABILITY'
    | 'DUPLICATE_KEY';

  constructor(key: string, code: ExperienceDefinitionError['code'], detail: string) {
    super(`Experience ${key}: ${code} (${detail})`);
    this.name = 'ExperienceDefinitionError';
    this.key = key;
    this.code = code;
  }
}

export interface ExperienceRegistry {
  get(key: string): ExperienceDefinition | undefined;
  keys(): string[];
}

/**
 * In-code registry (docs/stack.md §8): the concrete list of experiences is assembled by the server.
 * Validates all definitions at creation and fails early, before any LOAD, including
 * whether the platform offers all declared capabilities.
 */
export function createExperienceRegistry(
  definitions: readonly ExperienceDefinition[],
  options: DefinitionValidationOptions = {},
): ExperienceRegistry {
  const byKey = new Map<string, ExperienceDefinition>();
  for (const definition of definitions) {
    const key = definition.manifest.key;
    const validation = validateExperienceDefinition(definition, options);
    if (!validation.ok) {
      const detail =
        validation.code === 'UNSUPPORTED_SDK_VERSION'
          ? `declared ${validation.declared}, supported ${validation.supported}`
          : validation.code === 'UNSUPPORTED_CAPABILITY'
            ? `not offered: ${validation.capabilities.join(', ')}`
            : `fields: ${validation.fields.join(', ')}`;
      throw new ExperienceDefinitionError(key, validation.code, detail);
    }
    if (byKey.has(key)) throw new ExperienceDefinitionError(key, 'DUPLICATE_KEY', 'duplicate key');
    // `acme.typeshot` and `vuoo.typeshot` would share the `typeshot` namespace of commands and events.
    const namespace = experienceNamespace(key);
    if ([...byKey.keys()].some((other) => experienceNamespace(other) === namespace)) {
      throw new ExperienceDefinitionError(key, 'DUPLICATE_KEY', `duplicate namespace ${namespace}`);
    }
    byKey.set(key, definition);
  }
  return {
    get: (key) => byKey.get(key),
    keys: () => [...byKey.keys()],
  };
}
