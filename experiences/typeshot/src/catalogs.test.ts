import { messageParams, createTranslator, type Locale, type MessageValue } from '@vuoo/i18n';
import { describe, expect, it } from 'vitest';

import { catalogs, type TypeshotKey } from './catalogs.js';
import { CATEGORIES, PATTERN_IDS } from './rules/words.js';

const locales = Object.keys(catalogs) as Locale[];
const keysOf = (locale: Locale) => Object.keys(catalogs[locale]).sort();
const messageOf = (locale: Locale, key: string): MessageValue =>
  (catalogs[locale] as Record<string, MessageValue>)[key] as MessageValue;
const textsOf = (value: MessageValue) =>
  typeof value === 'string' ? [value] : Object.values(value);

describe('typeshot catalogs', () => {
  it('have the same key set in every locale', () => {
    for (const locale of locales) expect(keysOf(locale)).toEqual(keysOf('en-GB'));
  });

  it('start every key with the typeshot namespace', () => {
    for (const key of keysOf('en-GB')) expect(key.startsWith('typeshot.'), key).toBe(true);
  });

  it('use the same parameters per key in every locale', () => {
    for (const key of keysOf('en-GB')) {
      const expected = [...messageParams(messageOf('en-GB', key))].sort();
      for (const locale of locales) {
        expect([...messageParams(messageOf(locale, key))].sort(), `${locale} ${key}`).toEqual(
          expected,
        );
      }
    }
  });

  it('have no empty values', () => {
    for (const locale of locales) {
      for (const key of keysOf(locale)) {
        for (const text of textsOf(messageOf(locale, key)))
          expect(text.length, key).toBeGreaterThan(0);
      }
    }
  });

  it('label every category and syllable pattern of the classifier', () => {
    const keys = new Set(keysOf('en-GB'));
    for (const category of CATEGORIES)
      expect(keys.has(`typeshot.categories.${category}`), category).toBe(true);
    for (const pattern of PATTERN_IDS)
      expect(keys.has(`typeshot.patterns.${pattern}`), pattern).toBe(true);
    const labelled = [...keys].filter((key) => key.startsWith('typeshot.categories.'));
    expect(labelled).toHaveLength(CATEGORIES.length);
  });
});

describe('typeshot translator', () => {
  const key: TypeshotKey = 'typeshot.admin.round';

  it('translates with parameters per locale', () => {
    expect(createTranslator('en-GB', catalogs)(key, { number: 3 })).toBe('Round 3');
    expect(createTranslator('pt-BR', catalogs)(key, { number: 3 })).toBe('Rodada 3');
  });

  it('formats numeric parameters for the locale', () => {
    expect(createTranslator('en-GB', catalogs)('typeshot.display.points', { score: 1234567 })).toBe(
      '1,234,567 pts',
    );
    expect(createTranslator('pt-BR', catalogs)('typeshot.display.points', { score: 1234567 })).toBe(
      '1.234.567 pts',
    );
  });
});
