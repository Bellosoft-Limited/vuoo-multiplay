import { describe, expect, it } from 'vitest';

import { SUPPORTED_LOCALES, localeSchema } from './locale.js';

describe('localeSchema', () => {
  it('accepts every supported locale', () => {
    for (const locale of SUPPORTED_LOCALES) expect(localeSchema.parse(locale)).toBe(locale);
  });

  it('rejects unsupported and malformed locales', () => {
    for (const value of ['pt', 'en-US', 'pt-br', '', null, 42]) {
      expect(localeSchema.safeParse(value).success).toBe(false);
    }
  });
});
