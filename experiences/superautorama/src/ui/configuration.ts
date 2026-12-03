// The room configuration as the screens read it: `context.configuration` is untyped on the client.
import { superautoramaConfigurationSchema, type SuperautoramaConfiguration } from '../contracts.js';

/** The room configuration, or the defaults if it cannot be read (the server validated it at room creation). */
export function configurationOf(raw: unknown): SuperautoramaConfiguration {
  const parsed = superautoramaConfigurationSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : superautoramaConfigurationSchema.parse({});
}
