import { describe, expect, it } from 'vitest';

import {
  createPlatformTranslator,
  createTranslator,
  messageParams,
  pluralCategories,
  type Catalogs,
} from './index.js';

const catalogs = {
  'en-GB': {
    'test.greeting': 'Hello, {nickname}!',
    'test.score': 'Score: {points}',
    'test.braces': 'Use {{braces}} for {name}',
    'test.items': { one: '{count} item', other: '{count} items' },
    'test.players': { '0': 'No players', one: '{count} player', other: '{count} players' },
    'test.onlyEnglish': 'Only in English',
  },
  'pt-BR': {
    'test.greeting': 'Oi, {nickname}!',
    'test.score': 'Pontos: {points}',
    'test.braces': 'Use {{chaves}} para {name}',
    'test.items': { one: '{count} item', other: '{count} itens' },
    'test.players': { '0': 'Nenhuma pessoa', one: '{count} pessoa', other: '{count} pessoas' },
    'test.onlyEnglish': 'Somente pt',
  },
} satisfies Catalogs;

describe('createTranslator', () => {
  it('substitutes named parameters in the requested locale', () => {
    expect(createTranslator('en-GB', catalogs)('test.greeting', { nickname: 'Ana' })).toBe(
      'Hello, Ana!',
    );
    expect(createTranslator('pt-BR', catalogs)('test.greeting', { nickname: 'Ana' })).toBe(
      'Oi, Ana!',
    );
  });

  it('formats number parameters for the locale', () => {
    expect(createTranslator('en-GB', catalogs)('test.score', { points: 12345.5 })).toBe(
      'Score: 12,345.5',
    );
    expect(createTranslator('pt-BR', catalogs)('test.score', { points: 12345.5 })).toBe(
      'Pontos: 12.345,5',
    );
  });

  it('does not format string parameters', () => {
    expect(createTranslator('pt-BR', catalogs)('test.score', { points: '1000' })).toBe(
      'Pontos: 1000',
    );
  });

  it('leaves a placeholder without a parameter untouched', () => {
    expect(createTranslator('en-GB', catalogs)('test.greeting')).toBe('Hello, {nickname}!');
  });

  it('does not read inherited properties as parameters', () => {
    expect(createTranslator('en-GB', catalogs)('test.greeting', {})).toBe('Hello, {nickname}!');
  });

  it('escapes literal braces by doubling them', () => {
    expect(createTranslator('en-GB', catalogs)('test.braces', { name: 'x' })).toBe(
      'Use {braces} for x',
    );
  });

  it('selects plural variants with Intl.PluralRules', () => {
    const en = createTranslator('en-GB', catalogs);
    expect(en('test.items', { count: 1 })).toBe('1 item');
    expect(en('test.items', { count: 0 })).toBe('0 items');
    expect(en('test.items', { count: 1500 })).toBe('1,500 items');
    const pt = createTranslator('pt-BR', catalogs);
    expect(pt('test.items', { count: 1 })).toBe('1 item');
    expect(pt('test.items', { count: 0 })).toBe('0 item');
    expect(pt('test.items', { count: 2 })).toBe('2 itens');
  });

  it('uses the other variant when count is missing or not a number', () => {
    const en = createTranslator('en-GB', catalogs);
    expect(en('test.items')).toBe('{count} items');
    expect(en('test.items', { count: '1' })).toBe('1 items');
  });

  it('falls back to the reference locale, then to the key', () => {
    const partial = {
      'en-GB': { 'a.b': 'English' },
      'pt-BR': {},
    } as unknown as Catalogs<'a.b'>;
    const t = createTranslator('pt-BR', partial);
    expect(t('a.b')).toBe('English');
    expect(t.has('a.b')).toBe(true);
    expect(t('missing.key' as 'a.b')).toBe('missing.key');
    expect(t.has('missing.key')).toBe(false);
  });

  it('exposes its locale', () => {
    expect(createTranslator('pt-BR', catalogs).locale).toBe('pt-BR');
  });

  it('rejects an unknown key at compile time', () => {
    const t = createTranslator('en-GB', catalogs);
    // @ts-expect-error unknown key
    expect(t('test.unknown')).toBe('test.unknown');
  });
});

describe('createPlatformTranslator', () => {
  it('resolves keys of the requested namespaces in both locales', () => {
    expect(createPlatformTranslator('en-GB', ['common'])('common.action.close')).toBe('Close');
    expect(createPlatformTranslator('pt-BR', ['common'])('common.action.close')).toBe('Fechar');
  });

  it('merges several namespaces', () => {
    const t = createPlatformTranslator('pt-BR', ['common', 'ui']);
    expect(t('ui.dialog.cancel')).toBe('Cancelar');
    expect(t('common.participants.count', { count: 3 })).toMatch(/^3 /);
    expect(t('common.participants.count', { count: 3 })).not.toBe(
      t('common.participants.count', { count: 1 }).replace('1', '3'),
    );
  });
});

describe('exact plural form 0', () => {
  it('wins over the locale rules in every locale, which put 0 in other (en-GB) and one (pt-BR)', () => {
    expect(createTranslator('en-GB', catalogs)('test.players', { count: 0 })).toBe('No players');
    expect(createTranslator('pt-BR', catalogs)('test.players', { count: 0 })).toBe(
      'Nenhuma pessoa',
    );
  });

  it('leaves the other counts to the plural rules', () => {
    const en = createTranslator('en-GB', catalogs);
    const pt = createTranslator('pt-BR', catalogs);
    expect(en('test.players', { count: 1 })).toBe('1 player');
    expect(en('test.players', { count: 2 })).toBe('2 players');
    expect(pt('test.players', { count: 1 })).toBe('1 pessoa');
    expect(pt('test.players', { count: 2 })).toBe('2 pessoas');
  });

  it('without a 0 form, zero follows the plural rules as before', () => {
    expect(createTranslator('en-GB', catalogs)('test.items', { count: 0 })).toBe('0 items');
    expect(createTranslator('pt-BR', catalogs)('test.items', { count: 0 })).toBe('0 item');
  });

  it('is used by the platform participant counts', () => {
    // The pt-BR catalog has its own zero sentence: no digit, unlike the plural rules (which would give "0 ...").
    expect(
      createPlatformTranslator('pt-BR', ['common'])('common.participants.count', { count: 0 }),
    ).not.toMatch(/\d/);
    expect(
      createPlatformTranslator('en-GB', ['display'])('display.participants.count', { count: 0 }),
    ).toBe('No participants');
  });
});

describe('messageParams and pluralCategories', () => {
  it('lists parameters across plural variants and ignores escaped braces', () => {
    expect(messageParams('{b} and {a} and {{c}}')).toEqual(['a', 'b']);
    expect(messageParams({ one: '{count} of {total}', other: '{count} of {total}' })).toEqual([
      'count',
      'total',
    ]);
  });

  it('reports the categories the locale distinguishes', () => {
    expect(pluralCategories('en-GB')).toEqual(['one', 'other']);
    expect(pluralCategories('pt-BR')).toContain('one');
    expect(pluralCategories('pt-BR')).toContain('other');
  });
});
