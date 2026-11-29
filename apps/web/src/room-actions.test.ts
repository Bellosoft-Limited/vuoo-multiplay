import { describe, expect, it } from 'vitest';

import { createAdminTranslator } from './i18n.js';
import { ROOM_ACTION_COPY } from './room-actions.js';

// ADR-0008 — room actions in the room settings.

describe('room action texts', () => {
  it('every action and its confirmation resolve to a message in both locales', () => {
    const keys = Object.values(ROOM_ACTION_COPY).flatMap((copy) => [
      copy.label,
      ...Object.values(copy.confirm),
    ]);
    for (const t of [createAdminTranslator('pt-BR'), createAdminTranslator('en-GB')]) {
      for (const key of keys) expect(t.has(key), `${t.locale} ${key}`).toBe(true);
    }
  });

  it('writes the labels in each locale', () => {
    const pt = createAdminTranslator('pt-BR');
    const en = createAdminTranslator('en-GB');
    expect(pt(ROOM_ACTION_COPY.restart.label)).not.toBe(en(ROOM_ACTION_COPY.restart.label));
    expect(en(ROOM_ACTION_COPY.restart.label)).toBe('Restart');
  });
});
