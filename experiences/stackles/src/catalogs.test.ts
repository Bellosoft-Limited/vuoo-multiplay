import { messageParams, type Locale, type MessageValue } from '@vuoo/i18n';
import { describe, expect, it } from 'vitest';

import { catalogs } from './catalogs.js';
import { stacklesExperience } from './index.js';

const locales = Object.keys(catalogs) as Locale[];
const keysOf = (locale: Locale) => Object.keys(catalogs[locale]).sort();
const messageOf = (locale: Locale, key: string): MessageValue =>
  (catalogs[locale] as Record<string, MessageValue>)[key] as MessageValue;

describe('stackles catalogs', () => {
  it('have the same key set in every locale', () => {
    for (const locale of locales) expect(keysOf(locale)).toEqual(keysOf('en-GB'));
  });

  it('start every key with the stackles namespace', () => {
    for (const key of keysOf('en-GB')) expect(key.startsWith('stackles.'), key).toBe(true);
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

  it('hold the catalog block and every host action key of the manifest in each supported locale', () => {
    const { catalog, hostActions = [], locales: supported } = stacklesExperience.manifest;
    const keys = [
      catalog.title,
      catalog.description,
      ...hostActions.flatMap((action) => [
        action.label,
        ...(action.confirm
          ? [action.confirm.title, action.confirm.description, action.confirm.action]
          : []),
      ]),
    ];
    for (const locale of supported) {
      const messages: Record<string, unknown> = catalogs[locale];
      for (const key of keys) expect(messages[key], `${locale} ${key}`).toBeTruthy();
    }
  });
});
