// Localization (docs/localization.md): the only module the apps and experiences use to resolve text, plurals and formats.
// No React, no DOM, no transport: it depends only on `@vuoo/contracts` (the locale list).

export {
  DEFAULT_LOCALE,
  REFERENCE_LOCALE,
  SUPPORTED_LOCALES,
  UI_LOCALE_STORAGE_KEY,
  isLocale,
  negotiateLocale,
  type Locale,
} from './locale.js';
export {
  createTranslator,
  EXACT_PLURAL_FORMS,
  messageParams,
  pluralCategories,
  type Catalog,
  type Catalogs,
  type ExactPluralForm,
  type MessageParams,
  type MessageValue,
  type PluralCategory,
  type PluralMessage,
  type Translator,
} from './translator.js';
export {
  formatDate,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatPercent,
} from './format.js';
export {
  NAMESPACES,
  createPlatformTranslator,
  platformCatalog,
  rawPlatformCatalogs,
  type Namespace,
  type NamespaceKey,
  type PlatformKey,
} from './catalogs.js';
