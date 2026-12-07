import { messageParams, type Locale, type MessageValue } from '@vuoo/i18n';
import { describe, expect, it } from 'vitest';

import { catalogs } from './catalogs.js';
import { superautoramaExperience } from './index.js';
import { ISSUE_KEYS } from './ui/track-editor-model.js';

const locales = Object.keys(catalogs) as Locale[];
const keysOf = (locale: Locale) => Object.keys(catalogs[locale]).sort();
const messageOf = (locale: Locale, key: string): MessageValue =>
  (catalogs[locale] as Record<string, MessageValue>)[key] as MessageValue;

describe('superautorama catalogs', () => {
  it('have the same key set in every locale', () => {
    for (const locale of locales) expect(keysOf(locale)).toEqual(keysOf('en-GB'));
  });

  it('start every key with the superautorama namespace', () => {
    for (const key of keysOf('en-GB')) expect(key.startsWith('superautorama.'), key).toBe(true);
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

  it('have the catalog title, description and host action texts in every supported locale', () => {
    const { catalog, hostActions = [], locales: supported } = superautoramaExperience.manifest;
    const keys = [
      catalog.title,
      catalog.description,
      ...hostActions.flatMap((action) => [
        action.label,
        ...(action.confirm ? Object.values(action.confirm) : []),
      ]),
    ];
    for (const locale of supported) {
      const messages: Record<string, unknown> = catalogs[locale];
      for (const key of keys) expect(messages[key], `${locale} ${key}`).toBeTruthy();
    }
  });

  it('have the track editor texts, with every issue message, in every supported locale', () => {
    const editorKeys = keysOf('en-GB').filter((key) => key.startsWith('superautorama.editor.'));
    expect(editorKeys).toEqual(expect.arrayContaining(Object.values(ISSUE_KEYS)));
    for (const locale of superautoramaExperience.manifest.locales) {
      const messages: Record<string, unknown> = catalogs[locale];
      for (const key of editorKeys) expect(messages[key], `${locale} ${key}`).toBeTruthy();
    }
  });
});
