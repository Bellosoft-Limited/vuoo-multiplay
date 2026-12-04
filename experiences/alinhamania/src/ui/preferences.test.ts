// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { booleanPreference, previewPreference } from './preferences.js';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('boolean preference', () => {
  it('is on until the player changes it', () => {
    expect(previewPreference(document).get()).toBe(true);
  });

  it('is kept in the browser and read back by a new instance', () => {
    previewPreference(document).set(false);
    expect(localStorage.getItem('alinhamania.preview')).toBe('false');
    expect(previewPreference(document).get()).toBe(false);
    previewPreference(document).set(true);
    expect(previewPreference(document).get()).toBe(true);
  });

  it('ignores a stored value that is not a boolean', () => {
    localStorage.setItem('alinhamania.preview', 'maybe');
    expect(previewPreference(document).get()).toBe(true);
  });

  it('lasts until reload when storage is unavailable or refuses to write', () => {
    const none = booleanPreference('k', () => null);
    none.set(false);
    expect(none.get()).toBe(false);

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const refused = booleanPreference('k', () => localStorage);
    refused.set(false);
    expect(refused.get()).toBe(false);
  });
});
