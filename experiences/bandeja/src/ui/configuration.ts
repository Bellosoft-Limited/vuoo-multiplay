// The room configuration as the screens read it: `context.configuration` is untyped on the client.
import { bandejaConfigurationSchema, type BandejaConfiguration } from '../contracts.js';

const defaults = (): BandejaConfiguration => bandejaConfigurationSchema.parse({});

/** The room configuration, or the defaults if it cannot be read (the server validated it at room creation). */
export function configurationOf(raw: unknown): BandejaConfiguration {
  const parsed = bandejaConfigurationSchema.safeParse(raw ?? {});
  return parsed.success ? parsed.data : defaults();
}
