import { describe, expect, it } from 'vitest';

import {
  EXACT_PLURAL_FORMS,
  NAMESPACES,
  SUPPORTED_LOCALES,
  messageParams,
  pluralCategories,
  rawPlatformCatalogs,
  type MessageValue,
  type Namespace,
} from './index.js';

const catalogs = rawPlatformCatalogs();
const reference = catalogs['en-GB'];

function keysOf(locale: (typeof SUPPORTED_LOCALES)[number], namespace: Namespace): string[] {
  return Object.keys(catalogs[locale][namespace]).sort();
}

describe('platform catalogs', () => {
  it('support exactly the platform locales', () => {
    expect(Object.keys(catalogs).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  });

  describe.each(NAMESPACES)('namespace %s', (namespace) => {
    it('has the same keys in every locale', () => {
      const expected = keysOf('en-GB', namespace);
      for (const locale of SUPPORTED_LOCALES) expect(keysOf(locale, namespace)).toEqual(expected);
    });

    it('has the same parameters per key in every locale', () => {
      for (const [key, value] of Object.entries(reference[namespace])) {
        for (const locale of SUPPORTED_LOCALES) {
          const other = catalogs[locale][namespace][key] as MessageValue;
          expect({ key, locale, params: messageParams(other) }).toEqual({
            key,
            locale,
            params: messageParams(value),
          });
        }
      }
    });

    it('uses the same message shape (plain or plural) in every locale', () => {
      for (const [key, value] of Object.entries(reference[namespace])) {
        for (const locale of SUPPORTED_LOCALES) {
          const other = catalogs[locale][namespace][key] as MessageValue;
          expect({ key, locale, plural: typeof other === 'object' }).toEqual({
            key,
            locale,
            plural: typeof value === 'object',
          });
        }
      }
    });

    it('declares the same exact plural forms (0) in every locale', () => {
      const exactForms = (value: MessageValue) =>
        typeof value === 'string'
          ? []
          : EXACT_PLURAL_FORMS.filter((form) => Object.hasOwn(value, form));
      for (const [key, value] of Object.entries(reference[namespace])) {
        for (const locale of SUPPORTED_LOCALES) {
          const other = catalogs[locale][namespace][key] as MessageValue;
          expect({ key, locale, forms: exactForms(other) }).toEqual({
            key,
            locale,
            forms: exactForms(value),
          });
        }
      }
    });

    it('starts every key with the namespace, so files never collide', () => {
      for (const locale of SUPPORTED_LOCALES) {
        for (const key of keysOf(locale, namespace)) {
          expect(key.startsWith(`${namespace}.`)).toBe(true);
        }
      }
    });

    it('has non-empty messages and well-formed plural variants', () => {
      for (const locale of SUPPORTED_LOCALES) {
        const allowed = new Set<string>([...pluralCategories(locale), ...EXACT_PLURAL_FORMS]);
        for (const [key, value] of Object.entries(catalogs[locale][namespace])) {
          if (typeof value === 'string') {
            expect({ key, empty: value.trim() === '' }).toEqual({ key, empty: false });
            continue;
          }
          const categories = Object.keys(value);
          expect(categories).toContain('other');
          expect(categories).toContain('one');
          for (const category of categories) {
            expect({ key, category, valid: allowed.has(category) }).toEqual({
              key,
              category,
              valid: true,
            });
          }
        }
      }
    });
  });

  it('never repeats a key across namespaces', () => {
    const seen = new Set<string>();
    for (const namespace of NAMESPACES) {
      for (const key of Object.keys(reference[namespace])) {
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
  });
});
