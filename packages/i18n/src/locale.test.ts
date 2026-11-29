import { describe, expect, it } from 'vitest';

import { SUPPORTED_LOCALES, isLocale, negotiateLocale } from './index.js';

describe('negotiateLocale', () => {
  it('returns an exact match', () => {
    expect(negotiateLocale('pt-BR')).toBe('pt-BR');
    expect(negotiateLocale('en-GB')).toBe('en-GB');
  });

  it('matches case-insensitively', () => {
    expect(negotiateLocale('PT-br')).toBe('pt-BR');
  });

  it('maps a regional variant to the supported locale of the same language', () => {
    expect(negotiateLocale('pt-PT')).toBe('pt-BR');
    expect(negotiateLocale('pt')).toBe('pt-BR');
    expect(negotiateLocale('en-US')).toBe('en-GB');
  });

  it('honours Accept-Language quality values', () => {
    expect(negotiateLocale('en;q=0.5, pt-BR;q=0.9')).toBe('pt-BR');
    expect(negotiateLocale('fr-FR,fr;q=0.9,pt;q=0.8,en;q=0.7')).toBe('pt-BR');
  });

  it('ignores tags with q=0 and wildcards', () => {
    expect(negotiateLocale('pt-BR;q=0, *;q=0.5')).toBe('en-GB');
  });

  it('keeps the caller order for a navigator.languages list', () => {
    expect(negotiateLocale(['fr', 'pt-BR', 'en-GB'])).toBe('pt-BR');
    expect(negotiateLocale(['en-US', 'pt-BR'])).toBe('en-GB');
  });

  it('skips null entries, such as an empty stored preference', () => {
    expect(negotiateLocale([null, undefined, 'pt-BR'])).toBe('pt-BR');
  });

  it('falls back to en-GB for unsupported, empty or malformed input', () => {
    for (const value of ['fr-FR', 'de', '', ',;;', 'q=1', undefined, null, []]) {
      expect(negotiateLocale(value)).toBe('en-GB');
    }
  });
});

describe('isLocale', () => {
  it('accepts exactly the supported locales', () => {
    for (const locale of SUPPORTED_LOCALES) expect(isLocale(locale)).toBe(true);
    expect(isLocale('pt')).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });
});
