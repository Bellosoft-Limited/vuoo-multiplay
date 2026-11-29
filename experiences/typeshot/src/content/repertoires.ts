import type { Locale } from '@vuoo/i18n';

import type { Repertoire } from '../rules/words.js';
import { PT_BR_REPERTOIRE } from './pt-br-words.js';

/** Word repertoire per room locale. A locale without an authored pack is not declared in the manifest. */
const REPERTOIRES: Partial<Record<Locale, Repertoire>> = {
  'pt-BR': PT_BR_REPERTOIRE,
};

/** Repertoire for the room locale, or `undefined` when the experience has no content pack for it. */
export function repertoireFor(locale: Locale): Repertoire | undefined {
  return REPERTOIRES[locale];
}
