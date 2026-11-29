import { describe, expect, it } from 'vitest';

import { catalogs } from './catalogs.js';
import { defineTypeshot } from './index.js';

const { catalog, locales } = defineTypeshot().manifest;

describe('TypeShot catalog block (ADR-0006)', () => {
  it('is listed for everyone', () => {
    expect(catalog.visibility).toBe('listed');
  });

  it('has its title and description in the catalog of every supported locale', () => {
    for (const locale of locales) {
      const messages: Record<string, unknown> = catalogs[locale];
      expect(messages[catalog.title], `${locale} title`).toBeTruthy();
      expect(messages[catalog.description], `${locale} description`).toBeTruthy();
    }
  });
});
