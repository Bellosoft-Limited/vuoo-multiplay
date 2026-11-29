import adminEnGB from '../locales/en-GB/admin.json' with { type: 'json' };
import commonEnGB from '../locales/en-GB/common.json' with { type: 'json' };
import controllerEnGB from '../locales/en-GB/controller.json' with { type: 'json' };
import displayEnGB from '../locales/en-GB/display.json' with { type: 'json' };
import uiEnGB from '../locales/en-GB/ui.json' with { type: 'json' };
import adminPtBR from '../locales/pt-BR/admin.json' with { type: 'json' };
import commonPtBR from '../locales/pt-BR/common.json' with { type: 'json' };
import controllerPtBR from '../locales/pt-BR/controller.json' with { type: 'json' };
import displayPtBR from '../locales/pt-BR/display.json' with { type: 'json' };
import uiPtBR from '../locales/pt-BR/ui.json' with { type: 'json' };
import type { Locale } from './locale.js';
import { createTranslator, type Catalog, type Translator } from './translator.js';

// The en-GB files are the reference: the key types below derive from them.
const enGB = {
  common: commonEnGB,
  admin: adminEnGB,
  display: displayEnGB,
  controller: controllerEnGB,
  ui: uiEnGB,
};

/** Platform namespaces; each is one JSON file per locale in `packages/i18n/locales/<locale>/`. */
export type Namespace = keyof typeof enGB;
export const NAMESPACES = [
  'common',
  'admin',
  'display',
  'controller',
  'ui',
] as const satisfies readonly Namespace[];

/** Keys of one namespace (or the union of several), derived from its en-GB file. */
export type NamespaceKey<N extends Namespace> = N extends Namespace
  ? Extract<keyof (typeof enGB)[N], string>
  : never;

/** Every platform key. */
export type PlatformKey = NamespaceKey<Namespace>;

type NamespaceCatalogs = { readonly [N in Namespace]: Catalog<NamespaceKey<N>> };

// `satisfies` makes a key missing from a pt-BR file, or a value of the wrong shape in either locale, a type error.
const referenceCatalogs = enGB satisfies NamespaceCatalogs;
const ptBR = {
  common: commonPtBR,
  admin: adminPtBR,
  display: displayPtBR,
  controller: controllerPtBR,
  ui: uiPtBR,
} satisfies NamespaceCatalogs;

const platformCatalogs: Readonly<Record<Locale, Readonly<Record<Namespace, Catalog>>>> = {
  'en-GB': referenceCatalogs,
  'pt-BR': ptBR,
};

/** Merges the given namespaces of one locale into a single catalog (keys are unique across namespaces). */
export function platformCatalog<N extends Namespace>(
  locale: Locale,
  namespaces: readonly N[],
): Catalog<NamespaceKey<N>> {
  const merged: Record<string, Catalog[string]> = {};
  for (const namespace of namespaces) Object.assign(merged, platformCatalogs[locale][namespace]);
  return merged as Catalog<NamespaceKey<N>>;
}

/**
 * Translator over the platform catalogs, limited to the namespaces an app uses:
 * `createPlatformTranslator(locale, ['common', 'controller'])`. The key type is the union of those
 * namespaces' keys.
 */
export function createPlatformTranslator<N extends Namespace>(
  locale: Locale,
  namespaces: readonly N[],
): Translator<NamespaceKey<N>> {
  return createTranslator<NamespaceKey<N>>(locale, {
    'en-GB': platformCatalog('en-GB', namespaces),
    'pt-BR': platformCatalog('pt-BR', namespaces),
  });
}

/** Raw catalogs by locale and namespace, for tooling and tests. */
export function rawPlatformCatalogs(): Readonly<
  Record<Locale, Readonly<Record<Namespace, Catalog>>>
> {
  return platformCatalogs;
}
