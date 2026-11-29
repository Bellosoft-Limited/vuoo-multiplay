import { SUPPORTED_LOCALES } from '@vuoo/contracts';
import { PgDialect, getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { rooms } from './schema.js';

describe('rooms schema', () => {
  it('the locale CHECK lists exactly the supported locales (ADR-0011)', () => {
    const check = getTableConfig(rooms).checks.find((c) => c.name === 'rooms_locale_check');
    if (!check) throw new Error('rooms_locale_check is missing');
    const { sql } = new PgDialect().sqlToQuery(check.value);
    const listed = [...sql.matchAll(/'([^']+)'/g)].map((match) => match[1]);
    expect(listed.sort()).toEqual([...SUPPORTED_LOCALES].sort());
  });

  it('existing rows default to the reference locale', () => {
    expect(getTableConfig(rooms).columns.find((c) => c.name === 'locale')?.default).toBe('en-GB');
  });
});
