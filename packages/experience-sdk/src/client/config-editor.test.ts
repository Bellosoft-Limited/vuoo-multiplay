import { describe, expect, it, vi } from 'vitest';

import {
  configEditorName,
  loadConfigEditorModule,
  mountConfigEditor,
  type ConfigEditorContext,
  type ConfigEditorRegistry,
  type ConfigEditorSource,
  type MountConfigEditor,
} from './config-editor.js';
import { ExperienceUiLoadError } from './mount.js';

// Configuration field editors (docs/experience-sdk.md §11.1, ADR-0017).

const element = {} as HTMLElement;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function source(overrides: Partial<ConfigEditorSource> = {}) {
  const listeners = new Set<() => void>();
  const onChange = vi.fn();
  const value: ConfigEditorSource = {
    locale: 'en-GB',
    field: 'track',
    value: undefined,
    onChange,
    getValues: () => ({ laps: 3 }),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    ...overrides,
  };
  return { value, onChange, listeners };
}

const catalogs = {
  'en-GB': { 'probe.editor.title': 'Draw the track' },
  'pt-BR': { 'probe.editor.title': 'Desenhe a pista' },
};

describe('configEditorName', () => {
  it('reads a short identifier from x-vuoo-editor', () => {
    expect(configEditorName({ type: 'object', 'x-vuoo-editor': 'track' })).toBe('track');
    expect(configEditorName({ 'x-vuoo-editor': 'grid_2-b' })).toBe('grid_2-b');
  });

  it('ignores anything that is not a short identifier', () => {
    for (const marker of [undefined, '', 'two words', '1track', 'a/b', 'x'.repeat(65), 7, {}]) {
      expect(configEditorName({ 'x-vuoo-editor': marker })).toBeUndefined();
    }
    expect(configEditorName(null)).toBeUndefined();
    expect(configEditorName('track')).toBeUndefined();
  });
});

describe('loadConfigEditorModule', () => {
  it('only calls the loader of the requested experience', async () => {
    const module = { editors: { track: vi.fn() } };
    const probe = vi.fn(() => Promise.resolve(module));
    const other = vi.fn(() => Promise.resolve(module));
    await expect(
      loadConfigEditorModule({ 'vuoo.probe': probe, 'vuoo.other': other }, 'vuoo.probe'),
    ).resolves.toBe(module);
    expect(other).not.toHaveBeenCalled();
  });

  it('experience outside the registry, including a prototype key: UNKNOWN_EXPERIENCE', async () => {
    for (const key of ['vuoo.nada', 'constructor', '__proto__']) {
      await expect(loadConfigEditorModule({}, key)).rejects.toMatchObject({
        code: 'UNKNOWN_EXPERIENCE',
      });
    }
  });

  it('entrypoint without an object of functions in `editors`: INVALID_ENTRYPOINT', async () => {
    for (const loaded of [null, {}, { editors: null }, { editors: [] }, { editors: { a: 1 } }]) {
      const registry: ConfigEditorRegistry = { 'vuoo.probe': () => Promise.resolve(loaded) };
      await expect(loadConfigEditorModule(registry, 'vuoo.probe')).rejects.toMatchObject({
        code: 'INVALID_ENTRYPOINT',
      });
    }
  });
});

describe('mountConfigEditor', () => {
  it('mounts the named editor with a context over the source and the merged catalogs', async () => {
    const unmount = vi.fn();
    let received: ConfigEditorContext | undefined;
    const track = vi.fn<MountConfigEditor>((_, context) => {
      received = context;
      return unmount;
    });
    let current: unknown = { points: [] };
    const { value, onChange } = source({ locale: 'pt-BR' });
    Object.defineProperty(value, 'value', { get: () => current });
    const stop = mountConfigEditor(
      element,
      { 'vuoo.probe': () => Promise.resolve({ editors: { track }, catalogs }) },
      'vuoo.probe',
      'track',
      value,
    );
    await flush();
    expect(track).toHaveBeenCalledWith(element, expect.anything());
    expect(received?.locale).toBe('pt-BR');
    expect(received?.field).toBe('track');
    expect(received?.t('probe.editor.title')).toBe('Desenhe a pista');
    expect(received?.t('common.action.close')).not.toBe('common.action.close');
    expect(received?.value).toEqual({ points: [] });
    current = { points: [1] };
    expect(received?.value).toEqual({ points: [1] });
    expect(received?.getValues()).toEqual({ laps: 3 });
    received?.onChange({ points: [2] });
    expect(onChange).toHaveBeenCalledWith({ points: [2] });
    stop();
    expect(unmount).toHaveBeenCalledTimes(1);
    stop();
    expect(unmount).toHaveBeenCalledTimes(1);
  });

  it('after unmounting, ignores onChange and releases the listeners', async () => {
    let received: ConfigEditorContext | undefined;
    const track: MountConfigEditor = (_, context) => {
      received = context;
      context.subscribe(() => undefined);
      return () => undefined;
    };
    const { value, onChange, listeners } = source();
    const stop = mountConfigEditor(
      element,
      { 'vuoo.probe': () => Promise.resolve({ editors: { track } }) },
      'vuoo.probe',
      'track',
      value,
    );
    await flush();
    expect(listeners.size).toBe(1);
    stop();
    expect(listeners.size).toBe(0);
    received?.onChange(1);
    received?.subscribe(() => undefined);
    expect(onChange).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });

  it('unmounting before the module loads never mounts the editor', async () => {
    const track = vi.fn<MountConfigEditor>(() => () => undefined);
    const loading = deferred<unknown>();
    const onError = vi.fn();
    const stop = mountConfigEditor(
      element,
      { 'vuoo.probe': () => loading.promise },
      'vuoo.probe',
      'track',
      source().value,
      { onError },
    );
    stop();
    loading.resolve({ editors: { track } });
    await flush();
    expect(track).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('reports a missing editor, a failed load or mount and a bad return', async () => {
    const cases: ConfigEditorRegistry[] = [
      { 'vuoo.probe': () => Promise.resolve({ editors: {} }) },
      { 'vuoo.probe': () => Promise.reject(new Error('chunk')) },
      {
        'vuoo.probe': () =>
          Promise.resolve({
            editors: {
              track: () => {
                throw new Error('mount');
              },
            },
          }),
      },
      { 'vuoo.probe': () => Promise.resolve({ editors: { track: () => 'nothing' } }) },
      {},
    ];
    for (const registry of cases) {
      const onError = vi.fn();
      mountConfigEditor(element, registry, 'vuoo.probe', 'track', source().value, { onError });
      await flush();
      expect(onError).toHaveBeenCalledTimes(1);
    }
    const onError = vi.fn();
    mountConfigEditor(
      element,
      { 'vuoo.probe': () => Promise.resolve({ editors: {} }) },
      'vuoo.probe',
      'toString',
      source().value,
      { onError },
    );
    await flush();
    expect(onError.mock.calls[0]?.[0]).toBeInstanceOf(ExperienceUiLoadError);
  });
});
