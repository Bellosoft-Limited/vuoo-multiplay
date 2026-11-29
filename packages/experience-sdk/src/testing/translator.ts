import type { Locale } from '@vuoo/contracts';
import type { Translator } from '@vuoo/i18n';

import { createSessionTranslator, type ExperienceCatalogs } from '../client/translation.js';

/**
 * Translator as an interface receives it in `context.t`: the experience catalogs (if any) merged with the platform
 * `common` and `ui` namespaces. For tests that build an `ExperienceUiContext` by hand.
 */
export function createTestTranslator(
  locale: Locale = 'en-GB',
  catalogs?: ExperienceCatalogs,
): Translator {
  const translator = createSessionTranslator(locale);
  translator.useCatalogs(catalogs);
  return translator.t;
}
