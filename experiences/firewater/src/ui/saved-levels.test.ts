// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CustomLevel } from '../contracts.js';
import { blankLevel } from './level-editor-model.js';
import {
  createSavedLevelStore,
  MAX_SAVED_LEVELS,
  parseSavedLevels,
  SAVED_LEVELS_KEY,
  savedLevelName,
} from './saved-levels.js';

const level = (name: string) => blankLevel('custom-1', name);

afterEach(() => {
  window.localStorage.clear();
});

/** A name with an accented first letter, which code-point order would sort after "Zebra" (written as an escape). */
const ACCENTED = '\u00C1gua';

describe('saved levels', () => {
  it('saves, lists by name in the form’s language, finds and forgets levels', () => {
    const store = createSavedLevelStore(window, 'pt-BR');
    expect(store.save(level('Zebra'))).toBe('saved');
    expect(store.save(level(ACCENTED))).toBe('saved');
    expect(store.list().map((saved) => saved.name)).toEqual([ACCENTED, 'Zebra']);
    expect(store.find('  Zebra ')?.name).toBe('Zebra');
    store.remove('Zebra');
    expect(store.list().map((saved) => saved.name)).toEqual([ACCENTED]);
  });

  it('replaces a level of the same name instead of adding another', () => {
    const store = createSavedLevelStore(window, 'en-GB');
    store.save(level('Mine'));
    store.save({ ...level('Mine'), gems: [{ element: 'fire', at: [9, 15] }] });
    expect(store.list()).toHaveLength(1);
    expect(store.find('Mine')?.gems).toHaveLength(1);
  });

  it('saves a level still being made, refuses one that does not parse, and a new one when the store is full', () => {
    const store = createSavedLevelStore(window, 'en-GB');
    const broken = { ...level('Broken'), gems: 'none' } as unknown as CustomLevel;
    expect(store.save(broken)).toBe('invalid');
    expect(store.save(level(' '))).toBe('invalid');
    for (let n = 1; n <= MAX_SAVED_LEVELS; n += 1) store.save(level(`Level ${String(n)}`));
    expect(store.save(level('One too many'))).toBe('full');
    expect(store.save(level('Level 7'))).toBe('saved');
  });

  it('reads a tampered store as what still parses', () => {
    expect(parseSavedLevels('not json')).toEqual([]);
    expect(parseSavedLevels('{"levels":[]}')).toEqual([]);
    const kept = parseSavedLevels(JSON.stringify([level('A'), { name: 'B' }, level('A')]));
    expect(kept.map((saved) => saved.name)).toEqual(['A']);
    window.localStorage.setItem(SAVED_LEVELS_KEY, '[1, 2');
    expect(createSavedLevelStore(window, 'en-GB').list()).toEqual([]);
  });

  it('keeps names within the allowed length', () => {
    expect(savedLevelName('  Mine ')).toBe('Mine');
    expect(savedLevelName('')).toBeNull();
    expect(savedLevelName('x'.repeat(41))).toBeNull();
  });

  it('works without storage: lists nothing and says saving is unavailable', () => {
    const store = createSavedLevelStore(null, 'en-GB');
    expect(store.list()).toEqual([]);
    expect(store.save(level('Mine'))).toBe('unavailable');
    const stop = store.subscribe(() => undefined);
    expect(() => {
      stop();
    }).not.toThrow();
  });

  it('says saving is unavailable when the browser refuses to write', () => {
    const refusing = {
      localStorage: {
        getItem: () => null,
        setItem: () => {
          throw new Error('quota');
        },
      },
    } as unknown as Window;
    expect(createSavedLevelStore(refusing, 'en-GB').save(level('Mine'))).toBe('unavailable');
  });

  it('tells every listener of the page about a change, until it stops listening', () => {
    const store = createSavedLevelStore(window, 'en-GB');
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    expect(createSavedLevelStore(window, 'en-GB').save(level('Mine'))).toBe('saved');
    expect(listener).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new StorageEvent('storage', { key: SAVED_LEVELS_KEY }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'something.else' }));
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    store.remove('Mine');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
