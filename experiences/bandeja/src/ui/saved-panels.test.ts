// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PanelSpec } from '../rules/panel.js';
import {
  createSavedPanelStore,
  MAX_SAVED_PANELS,
  parseSavedPanels,
  SAVED_PANELS_KEY,
} from './saved-panels.js';

const ONE: PanelSpec = { holeRadius: 30, holes: [[500, 600]], targets: [0] };
const TWO: PanelSpec = {
  holeRadius: 30,
  holes: [
    [500, 600],
    [200, 800],
  ],
  targets: [0, 1],
};

describe('saved panels', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('saves by name, lists by name in the form language and replaces a name already saved', () => {
    const store = createSavedPanelStore(window, 'pt-BR');
    expect(store.list()).toEqual([]);
    expect(store.save('  Zebra ', ONE)).toBe('saved');
    // A name starting with an accented capital (escaped for the English-only source check) sorts as in pt-BR.
    const accented = 'Árvore';
    expect(store.save(accented, ONE)).toBe('saved');
    expect(store.list().map((saved) => saved.name)).toEqual([accented, 'Zebra']);
    expect(store.save('Zebra', TWO)).toBe('saved');
    expect(store.find('Zebra')?.panel).toEqual({ name: 'Zebra', ...TWO });
    expect(store.list()).toHaveLength(2);
  });

  it('refuses an empty or too long name and an empty drawing', () => {
    const store = createSavedPanelStore(window, 'en-GB');
    expect(store.save('   ', ONE)).toBe('invalid');
    expect(store.save('x'.repeat(41), ONE)).toBe('invalid');
    expect(store.save('Empty', { holeRadius: 30, holes: [], targets: [] })).toBe('invalid');
    expect(store.list()).toEqual([]);
  });

  it(`keeps at most ${String(MAX_SAVED_PANELS)} panels, but still replaces one of them`, () => {
    const store = createSavedPanelStore(window, 'en-GB');
    for (let i = 0; i < MAX_SAVED_PANELS; i += 1) {
      expect(store.save(`Panel ${String(i)}`, ONE)).toBe('saved');
    }
    expect(store.save('One more', ONE)).toBe('full');
    expect(store.save('Panel 7', TWO)).toBe('saved');
  });

  it('removes a panel and tells every listener of the page', () => {
    const store = createSavedPanelStore(window, 'en-GB');
    const other = createSavedPanelStore(window, 'en-GB');
    const heard = vi.fn();
    const stop = other.subscribe(heard);
    store.save('Loop', ONE);
    store.remove('Loop');
    store.remove('Not saved');
    expect(other.list()).toEqual([]);
    expect(heard).toHaveBeenCalledTimes(2);
    stop();
    store.save('Loop', ONE);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('reads a broken or tampered store as empty, skipping entries that do not parse', () => {
    expect(parseSavedPanels('not json')).toEqual([]);
    expect(parseSavedPanels('{"name":"x"}')).toEqual([]);
    expect(
      parseSavedPanels(
        JSON.stringify([
          { name: 'Good', ...ONE },
          { name: '', ...ONE },
          { ...ONE },
          { name: 'Outside', holeRadius: 30, holes: [[5000, 2]], targets: [0] },
          { name: 'Good', ...TWO },
          'nope',
        ]),
      ),
    ).toEqual([{ name: 'Good', panel: { name: 'Good', ...ONE } }]);
    window.localStorage.setItem(SAVED_PANELS_KEY, '[[[');
    expect(createSavedPanelStore(window, 'en-GB').list()).toEqual([]);
  });

  it('works without storage: empty, and saving says it cannot', () => {
    const store = createSavedPanelStore(null, 'en-GB');
    expect(store.list()).toEqual([]);
    expect(store.save('Loop', ONE)).toBe('unavailable');
    expect(store.subscribe(() => undefined)).toBeTypeOf('function');
  });
});
