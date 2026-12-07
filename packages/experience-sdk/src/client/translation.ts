import { SUPPORTED_LOCALES, type Locale } from '@vuoo/contracts';
import {
  createTranslator,
  platformCatalog,
  type Catalog,
  type Catalogs,
  type Translator,
} from '@vuoo/i18n';

// Translator of an experience interface (`context.t`, docs/experience-sdk.md §10.1; ADR-0011). The SDK client merges the catalogs the
// experience exports with the platform `common` and `ui` namespaces, so a game can reuse shared labels such as
// "Cancel". Keys cannot collide: experience keys start with the game namespace, platform keys with theirs.

/** What an experience entrypoint exports as `catalogs`: its own keys per locale (`experiences/<game>/locales`). */
export type ExperienceCatalogs = Catalogs;

function mergedCatalogs(experience: ExperienceCatalogs | undefined): Catalogs {
  const merged = {} as Record<Locale, Catalog>;
  for (const locale of SUPPORTED_LOCALES) {
    merged[locale] = {
      ...platformCatalog(locale, ['common', 'ui']),
      ...experience?.[locale],
    };
  }
  return merged;
}

/**
 * Translator over an experience module's catalogs merged with the platform `common` and `ui` namespaces, for `locale`:
 * what an interface receives in `context.t`, also given to configuration editors (docs/experience-sdk.md §11.1).
 */
export function createExperienceTranslator(
  locale: Locale,
  catalogs: ExperienceCatalogs | undefined,
): Translator {
  return createTranslator<string>(locale, mergedCatalogs(catalogs));
}

/**
 * Translator whose catalogs can be replaced once, after the experience module is downloaded. The function handed to
 * the interface is stable, so it can be captured before `mount` runs.
 */
export interface SessionTranslator {
  readonly t: Translator;
  /** Merges the experience catalogs (called by `mountExperienceUi` right after loading the module). */
  useCatalogs(catalogs: ExperienceCatalogs | undefined): void;
}

export function createSessionTranslator(locale: Locale): SessionTranslator {
  let current = createExperienceTranslator(locale, undefined);
  const t = Object.assign(
    (key: string, params?: Parameters<Translator>[1]) => current(key, params),
    {
      locale,
      has: (key: string) => current.has(key),
    },
  ) satisfies Translator;
  return {
    t,
    useCatalogs(catalogs) {
      current = createExperienceTranslator(locale, catalogs);
    },
  };
}
