// Arena catalogs: the texts of the game (`tictaccrazy.*`, the phones show the same screens) plus the ones of the
// Arena itself (`tictacarena.*`: the catalog entry and the big screen).
import type { Catalogs } from '@vuoo/i18n';

import { catalogs as gameCatalogs } from '../catalogs.js';
import enGB from './locales/en-GB.json' with { type: 'json' };
import ptBR from './locales/pt-BR.json' with { type: 'json' };

/** The keys the Arena adds, derived from its own en-GB catalog. */
export type ArenaKey = Extract<keyof typeof enGB, string>;

export const catalogs = {
  'en-GB': { ...gameCatalogs['en-GB'], ...enGB },
  'pt-BR': { ...gameCatalogs['pt-BR'], ...ptBR },
} satisfies Catalogs;
