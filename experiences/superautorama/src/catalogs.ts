// Super Autorama UI catalogs (ADR-0011). The en-GB file is the reference: the key type derives from it, and a pt-BR
// file that lacks a key fails `tsc`. The entrypoints export `catalogs` so the SDK merges them into `context.t`.
import type { Catalogs } from '@vuoo/i18n';

import enGB from './locales/en-GB.json' with { type: 'json' };
import ptBR from './locales/pt-BR.json' with { type: 'json' };

/** Every superautorama message key, derived from the en-GB catalog. */
export type SuperautoramaKey = Extract<keyof typeof enGB, string>;

export const catalogs = {
  'en-GB': enGB,
  'pt-BR': ptBR,
} satisfies Catalogs<SuperautoramaKey>;
