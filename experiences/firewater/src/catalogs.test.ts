import { messageParams, type Locale, type MessageValue } from '@vuoo/i18n';
import { describe, expect, it } from 'vitest';

import {
  catalogs,
  CONTROL_KEYS,
  DEATH_CAUSE_KEYS,
  FAIL_REASON_KEYS,
  LEVEL_NAME_KEYS,
  ROLE_NAME_KEYS,
  ROLE_TIP_KEYS,
  YOU_ARE_KEYS,
} from './catalogs.js';
import { firewaterExperience } from './index.js';
import { BUILT_IN_LEVELS } from './rules/levels/index.js';

const locales = Object.keys(catalogs) as Locale[];
const keysOf = (locale: Locale) => Object.keys(catalogs[locale]).sort();
const messageOf = (locale: Locale, key: string): MessageValue =>
  (catalogs[locale] as Record<string, MessageValue>)[key] as MessageValue;

describe('firewater catalogs', () => {
  it('have the same key set in every locale', () => {
    for (const locale of locales) expect(keysOf(locale)).toEqual(keysOf('en-GB'));
  });

  it('start every key with the firewater namespace', () => {
    for (const key of keysOf('en-GB')) expect(key.startsWith('firewater.'), key).toBe(true);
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
    const { catalog, hostActions = [], locales: supported } = firewaterExperience.manifest;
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

  it('keep the title "Fire x Water" in every locale', () => {
    for (const locale of locales) {
      expect(messageOf(locale, 'firewater.catalog.title')).toBe('Fire x Water');
    }
  });

  it('name every built-in level', () => {
    for (const level of BUILT_IN_LEVELS) {
      expect(Object.keys(LEVEL_NAME_KEYS), level.id).toContain(level.id);
    }
  });

  it('point every key map at a key of the catalogs', () => {
    const maps = [
      ROLE_NAME_KEYS,
      YOU_ARE_KEYS,
      ROLE_TIP_KEYS,
      LEVEL_NAME_KEYS,
      FAIL_REASON_KEYS,
      DEATH_CAUSE_KEYS,
      CONTROL_KEYS,
    ];
    for (const key of maps.flatMap((map) => Object.values(map))) {
      for (const locale of locales) expect(messageOf(locale, key), `${locale} ${key}`).toBeTruthy();
    }
  });
});
