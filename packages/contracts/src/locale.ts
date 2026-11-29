import { z } from 'zod';

/**
 * Locales the platform supports (docs/localization.md). `en-GB` is the reference catalog. The list lives in `contracts`
 * because the HTTP and realtime schemas need `localeSchema` (room locale, join response, snapshot) and
 * `contracts` may not import `@vuoo/i18n`, which sits outside it; `@vuoo/i18n` re-exports these values.
 */
export const SUPPORTED_LOCALES = ['en-GB', 'pt-BR'] as const;

export const localeSchema = z.enum(SUPPORTED_LOCALES);
export type Locale = z.infer<typeof localeSchema>;

/**
 * Locale of a room created without an explicit one, and the fallback when nothing offered is supported. Rooms that
 * existed before `Room.locale` were migrated to it (docs/domain-model.md §3.2).
 */
export const DEFAULT_LOCALE: Locale = 'en-GB';
