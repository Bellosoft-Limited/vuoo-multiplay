import { UI_LOCALE_STORAGE_KEY } from '@vuoo/i18n';
import { describe, expect, it } from 'vitest';

import { initialUiLocale, localeName, storeUiLocale } from './ui-locale.js';

const storage = (value: string | null) => ({
  getItem: (key: string) => (key === UI_LOCALE_STORAGE_KEY ? value : null),
});

describe('initialUiLocale', () => {
  it('uses the stored choice before the browser languages', () => {
    expect(initialUiLocale(['en-US'], storage('pt-BR'))).toBe('pt-BR');
  });

  it('negotiates the browser languages when nothing valid is stored', () => {
    expect(initialUiLocale(['pt-PT', 'en-US'], storage(null))).toBe('pt-BR');
    expect(initialUiLocale(['fr-FR', 'en-US'], storage('xx'))).toBe('en-GB');
  });

  it('falls back to en-GB without storage, with failing storage and with unsupported languages', () => {
    expect(initialUiLocale(['fr-FR'], null)).toBe('en-GB');
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
    };
    expect(initialUiLocale(['pt-BR'], broken)).toBe('pt-BR');
  });
});

describe('localeName', () => {
  it('names each locale in its own language', () => {
    expect(localeName('pt-BR').toLowerCase()).toContain('portugu');
    expect(localeName('en-GB').toLowerCase()).toContain('english');
  });
});

describe('storeUiLocale', () => {
  it('writes the choice under the storage key', () => {
    const written = new Map<string, string>();
    storeUiLocale('pt-BR', { setItem: (key, value) => void written.set(key, value) });
    expect(written.get(UI_LOCALE_STORAGE_KEY)).toBe('pt-BR');
  });

  it('survives missing or blocked storage', () => {
    expect(() => {
      storeUiLocale('en-GB', null);
    }).not.toThrow();
    expect(() => {
      storeUiLocale('en-GB', {
        setItem: () => {
          throw new Error('blocked');
        },
      });
    }).not.toThrow();
  });
});
