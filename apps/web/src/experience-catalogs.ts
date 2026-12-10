import type { CatalogExperience } from '@vuoo/contracts';
import { createTranslator, type Catalogs, type Locale } from '@vuoo/i18n';

/** What the menu needs from an experience package: its text catalogs and its icon (manifest `catalog`, ADR-0006). */
export interface ExperienceCatalogUi {
  catalogs: Catalogs;
  iconUrl: string;
}

/**
 * `experienceKey → import()` of the catalogs and the icon (ADR-0009: experience packages only through `import()`).
 * Each experience the server lists must have an entry; `experience-catalogs.test.ts` checks every shipped one.
 */
export const experienceCatalogs: Readonly<Record<string, () => Promise<ExperienceCatalogUi>>> = {
  'vuoo.typeshot': async () => {
    const [{ catalogs }, icon] = await Promise.all([
      import('@vuoo/typeshot/locales'),
      import('@vuoo/typeshot/assets/icon.svg?url'),
    ]);
    return { catalogs, iconUrl: icon.default };
  },
  'vuoo.stackles': async () => {
    const [{ catalogs }, icon] = await Promise.all([
      import('@vuoo/stackles/locales'),
      import('@vuoo/stackles/assets/icon.svg?url'),
    ]);
    return { catalogs, iconUrl: icon.default };
  },
  'vuoo.tictaccrazy': async () => {
    const [{ catalogs }, icon] = await Promise.all([
      import('@vuoo/tictaccrazy/locales'),
      import('@vuoo/tictaccrazy/assets/icon.svg?url'),
    ]);
    return { catalogs, iconUrl: icon.default };
  },
  'vuoo.tictacarena': async () => {
    const [{ catalogs }, icon] = await Promise.all([
      import('@vuoo/tictaccrazy/arena-locales'),
      import('@vuoo/tictaccrazy/assets/icon.svg?url'),
    ]);
    return { catalogs, iconUrl: icon.default };
  },
  'vuoo.superautorama': async () => {
    const [{ catalogs }, icon] = await Promise.all([
      import('@vuoo/superautorama/locales'),
      import('@vuoo/superautorama/assets/icon.svg?url'),
    ]);
    return { catalogs, iconUrl: icon.default };
  },
  'vuoo.bandeja': async () => {
    const [{ catalogs }, icon] = await Promise.all([
      import('@vuoo/bandeja/locales'),
      import('@vuoo/bandeja/assets/icon.svg?url'),
    ]);
    return { catalogs, iconUrl: icon.default };
  },
  'vuoo.firewater': async () => {
    const [{ catalogs }, icon] = await Promise.all([
      import('@vuoo/firewater/locales'),
      import('@vuoo/firewater/assets/icon.svg?url'),
    ]);
    return { catalogs, iconUrl: icon.default };
  },
};

export interface ExperienceCard {
  title: string;
  description: string;
  iconUrl: string | undefined;
}

/**
 * Title, description and icon of a catalog item in the UI locale. Without an entry in the registry (or while
 * it loads) the card shows the proper noun from the server and no description.
 */
export function describeExperience(
  experience: CatalogExperience,
  ui: ExperienceCatalogUi | undefined,
  locale: Locale,
): ExperienceCard {
  if (!ui) return { title: experience.name, description: '', iconUrl: undefined };
  const t = createTranslator(locale, ui.catalogs);
  return {
    title: t.has(experience.titleKey) ? t(experience.titleKey) : experience.name,
    description: t.has(experience.descriptionKey) ? t(experience.descriptionKey) : '',
    iconUrl: ui.iconUrl,
  };
}

/** Loads the registry entries of the given keys; a failed or missing entry is simply absent. */
export async function loadExperienceCatalogs(
  keys: readonly string[],
): Promise<Record<string, ExperienceCatalogUi>> {
  const entries = await Promise.all(
    keys.map(async (key) => {
      const load = experienceCatalogs[key];
      if (!load) return undefined;
      try {
        return [key, await load()] as const;
      } catch {
        return undefined;
      }
    }),
  );
  return Object.fromEntries(entries.filter((entry) => entry !== undefined));
}
