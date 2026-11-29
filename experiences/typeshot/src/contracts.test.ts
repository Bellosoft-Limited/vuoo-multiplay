import { describe, expect, it } from 'vitest';
import {
  emptyPayloadSchema,
  keysTypedPayloadSchema,
  typeshotConfigurationSchema,
} from './contracts.js';

const keys = (count: number) => Array.from({ length: count }, (_, i) => ({ key: 'a', at: i * 50 }));
const ok = (payload: unknown) => keysTypedPayloadSchema.safeParse(payload).success;

describe('typeshotConfigurationSchema', () => {
  it('applies defaults', () => {
    expect(typeshotConfigurationSchema.parse({})).toEqual({
      wordsPerGame: 20,
      lateToleranceMs: 3000,
    });
  });

  it('rejects out-of-range values and unknown fields', () => {
    expect(typeshotConfigurationSchema.safeParse({ locale: 'pt-BR' }).success).toBe(false);
    expect(typeshotConfigurationSchema.safeParse({ wordsPerGame: 4 }).success).toBe(false);
    expect(typeshotConfigurationSchema.safeParse({ wordsPerGame: 41 }).success).toBe(false);
    expect(typeshotConfigurationSchema.safeParse({ lateToleranceMs: 100 }).success).toBe(false);
    expect(typeshotConfigurationSchema.safeParse({ extra: 1 }).success).toBe(false);
  });
});

describe('keysTypedPayloadSchema', () => {
  it('accepts valid batches, including accented and decomposed letters', () => {
    expect(ok({ keys: [{ key: 'a', at: 0 }] })).toBe(true);
    expect(ok({ keys: keys(16) })).toBe(true);
    expect(ok({ keys: [{ key: 'é', at: 0 }] })).toBe(true);
    expect(ok({ keys: [{ key: 'é', at: 0 }] })).toBe(true);
    expect(ok({ keys: [{ key: 'Ç', at: 0 }] })).toBe(true);
  });

  it('rejects an empty batch and more than 16 keys', () => {
    expect(ok({ keys: [] })).toBe(false);
    expect(ok({ keys: keys(17) })).toBe(false);
  });

  it('rejects keys that are not a single letter', () => {
    expect(ok({ keys: [{ key: 'ab', at: 0 }] })).toBe(false);
    expect(ok({ keys: [{ key: '1', at: 0 }] })).toBe(false);
    expect(ok({ keys: [{ key: '', at: 0 }] })).toBe(false);
  });

  it('rejects bad timestamps', () => {
    expect(ok({ keys: [{ key: 'a', at: -1 }] })).toBe(false);
    expect(ok({ keys: [{ key: 'a', at: 3_600_001 }] })).toBe(false);
    expect(ok({ keys: [{ key: 'a', at: 1.5 }] })).toBe(false);
    expect(
      ok({
        keys: [
          { key: 'a', at: 10 },
          { key: 'b', at: 10 },
        ],
      }),
    ).toBe(false);
    expect(
      ok({
        keys: [
          { key: 'a', at: 10 },
          { key: 'b', at: 5 },
        ],
      }),
    ).toBe(false);
  });

  it('rejects extra fields', () => {
    expect(ok({ keys: [{ key: 'a', at: 0, extra: 1 }] })).toBe(false);
    expect(ok({ keys: [{ key: 'a', at: 0 }], extra: 1 })).toBe(false);
  });
});

describe('emptyPayloadSchema', () => {
  it('accepts only {}', () => {
    expect(emptyPayloadSchema.safeParse({}).success).toBe(true);
    expect(emptyPayloadSchema.safeParse({ a: 1 }).success).toBe(false);
  });
});
