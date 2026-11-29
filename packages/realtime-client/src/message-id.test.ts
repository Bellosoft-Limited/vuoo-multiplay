import { describe, expect, it } from 'vitest';

import { createMessageId } from './message-id.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('createMessageId', () => {
  it('generates a valid UUID v4, distinct on each call', () => {
    const ids = new Set(Array.from({ length: 100 }, () => createMessageId()));
    expect(ids.size).toBe(100);
    for (const id of ids) expect(id).toMatch(UUID_V4);
  });

  it('works without crypto.randomUUID (page served over HTTP on the local network)', () => {
    const insecure = { getRandomValues: crypto.getRandomValues.bind(crypto) };
    expect(createMessageId(insecure)).toMatch(UUID_V4);
  });
});
