// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createSavedTrackStore,
  MAX_SAVED_TRACKS,
  parseSavedTracks,
  SAVED_TRACKS_KEY,
} from './saved-tracks.js';
import type { EditorPoint } from './track-editor-model.js';

const SQUARE: EditorPoint[] = [
  [100, 100],
  [500, 100],
  [500, 500],
  [100, 500],
];

describe('saved tracks', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('saves by name, lists by name in the form language and replaces a name already saved', () => {
    const store = createSavedTrackStore(window, 'pt-BR');
    expect(store.list()).toEqual([]);
    expect(store.save('  Zebra ', SQUARE)).toBe('saved');
    // A name starting with an accented capital (escaped for the English-only source check) sorts as in pt-BR.
    const accented = '\u00C1rvore';
    expect(store.save(accented, SQUARE)).toBe('saved');
    expect(store.list().map((track) => track.name)).toEqual([accented, 'Zebra']);
    expect(store.save('Zebra', SQUARE.slice(0, 2))).toBe('saved');
    expect(store.find('Zebra')?.points).toHaveLength(2);
    expect(store.list()).toHaveLength(2);
  });

  it('refuses an empty or too long name and an empty drawing', () => {
    const store = createSavedTrackStore(window, 'en-GB');
    expect(store.save('   ', SQUARE)).toBe('invalid');
    expect(store.save('x'.repeat(41), SQUARE)).toBe('invalid');
    expect(store.save('Empty', [])).toBe('invalid');
    expect(store.list()).toEqual([]);
  });

  it(`keeps at most ${String(MAX_SAVED_TRACKS)} tracks, but still replaces one of them`, () => {
    const store = createSavedTrackStore(window, 'en-GB');
    for (let i = 0; i < MAX_SAVED_TRACKS; i += 1) {
      expect(store.save(`Track ${String(i)}`, SQUARE)).toBe('saved');
    }
    expect(store.save('One more', SQUARE)).toBe('full');
    expect(store.save('Track 7', SQUARE.slice(0, 3))).toBe('saved');
  });

  it('removes a track and tells every listener of the page', () => {
    const store = createSavedTrackStore(window, 'en-GB');
    const other = createSavedTrackStore(window, 'en-GB');
    const heard = vi.fn();
    const stop = other.subscribe(heard);
    store.save('Loop', SQUARE);
    store.remove('Loop');
    store.remove('Not saved');
    expect(other.list()).toEqual([]);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    store.save('Loop', SQUARE);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('reads a broken or tampered store as empty, skipping entries that do not parse', () => {
    expect(parseSavedTracks('not json')).toEqual([]);
    expect(parseSavedTracks('{"name":"x"}')).toEqual([]);
    expect(
      parseSavedTracks(
        JSON.stringify([
          { name: 'Good', points: [[10.4, 20.6]], flat: [1, 0, 9] },
          { name: '', points: [[1, 2]] },
          { name: 'Outside', points: [[5000, 2]] },
          { name: 'Good', points: [[3, 4]] },
          { name: 'Odd flat', points: [[3, 4]], flat: 'yes' },
          'nope',
        ]),
      ),
    ).toEqual([
      { name: 'Good', points: [[10, 21]], flat: [0, 1] },
      { name: 'Odd flat', points: [[3, 4]], flat: [] },
    ]);
    window.localStorage.setItem(SAVED_TRACKS_KEY, '[[[');
    expect(createSavedTrackStore(window, 'en-GB').list()).toEqual([]);
  });

  it('works without storage: empty, and saving says it cannot', () => {
    const store = createSavedTrackStore(null, 'en-GB');
    expect(store.list()).toEqual([]);
    expect(store.save('Loop', SQUARE)).toBe('unavailable');
    expect(store.subscribe(() => undefined)).toBeTypeOf('function');
  });
});
