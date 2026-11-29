import { z } from 'zod';

import {
  issuePaths,
  type ExperienceConfiguration,
  type ExperienceDefinition,
} from './definition.js';

export type ConfigurationValidation<TConfig> =
  { ok: true; config: TConfig } | { ok: false; code: 'INVALID_CONFIGURATION'; fields: string[] };

/**
 * Validates the configuration received against the experience's `configurationSchema` (05 §11; ADR-0006).
 * Returns the normalized configuration (with defaults applied), which is the one that must be persisted.
 * On error, only the field paths — never values nor internal messages.
 */
export function validateExperienceConfig<TConfig extends ExperienceConfiguration>(
  definition: ExperienceDefinition<TConfig>,
  raw: unknown,
): ConfigurationValidation<TConfig> {
  const result = definition.configurationSchema.safeParse(raw);
  if (!result.success) {
    return { ok: false, code: 'INVALID_CONFIGURATION', fields: issuePaths(result.error) };
  }
  return { ok: true, config: result.data };
}

/**
 * Description of the `configurationSchema` in JSON Schema (2020-12), so the Admin can build the room
 * creation form (ADR-0009). Describes the input (`io: 'input'`), with defaults and limits; what
 * has no JSON Schema representation becomes `{}` and is treated by the Admin as a free field. Validation
 * remains the server's, through `validateExperienceConfig`.
 */
export function describeExperienceConfig(
  definition: ExperienceDefinition,
): Record<string, unknown> {
  return z.toJSONSchema(definition.configurationSchema, {
    io: 'input',
    unrepresentable: 'any',
  });
}
