// On-screen keyboard per room locale (docs/localization.md: layouts and input rules belong to the locale pack, not to the
// engine). A dead key waits for the next letter, as on a computer: ´ then a = á.
import type { Locale } from '@vuoo/i18n';

export type KeyboardKey = { kind: 'letter'; value: string } | { kind: 'dead'; value: string };

export interface KeyboardLayout {
  rows: readonly { keys: readonly KeyboardKey[]; indent: number }[];
  /** Dead key → letter → composed letter. A letter the accent does not combine with comes out bare. */
  combos: Readonly<Record<string, Readonly<Record<string, string>>>>;
}

const letters = (row: string): KeyboardKey[] =>
  Array.from(row, (value) => ({ kind: 'letter', value }) as const);

/** ABNT2 without Shift: the three accents the repertoire uses are on screen (no word uses the grave accent). */
const PT_BR: KeyboardLayout = {
  rows: [
    { keys: [...letters('qwertyuiop'), { kind: 'dead', value: '´' }], indent: 0 },
    { keys: [...letters('asdfghjklç'), { kind: 'dead', value: '~' }], indent: 0.35 },
    { keys: [...letters('zxcvbnm'), { kind: 'dead', value: '^' }], indent: 1.1 },
  ],
  combos: {
    '´': { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú' },
    '~': { a: 'ã', o: 'õ' },
    '^': { a: 'â', e: 'ê', o: 'ô' },
  },
};

const KEYBOARDS: Partial<Record<Locale, KeyboardLayout>> = { 'pt-BR': PT_BR };

/** Plain QWERTY for a locale without its own layout. */
const QWERTY: KeyboardLayout = {
  rows: [
    { keys: letters('qwertyuiop'), indent: 0 },
    { keys: letters('asdfghjkl'), indent: 0.5 },
    { keys: letters('zxcvbnm'), indent: 1.5 },
  ],
  combos: {},
};

export const keyboardFor = (locale: Locale): KeyboardLayout => KEYBOARDS[locale] ?? QWERTY;

/** Joins a pending dead key and a letter. */
export function compose(layout: KeyboardLayout, dead: string | null, letter: string): string {
  return (dead !== null ? layout.combos[dead]?.[letter] : undefined) ?? letter;
}
