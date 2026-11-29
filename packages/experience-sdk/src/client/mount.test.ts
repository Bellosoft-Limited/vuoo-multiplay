import { describe, expect, it, vi } from 'vitest';

import type { ExperienceUiSession } from './experience-client.js';
import {
  ExperienceUiLoadError,
  loadExperienceUi,
  mountExperienceUi,
  type ExperienceUiRegistry,
} from './mount.js';
import type { ExperienceUiContext, MountExperienceUi } from './ui.js';

// On-demand loading of the interface entrypoints (docs/experience-sdk.md §10.1, ADR-0009).

const element = {} as HTMLElement;

function session(experienceKey = 'vuoo.probe') {
  const close = vi.fn();
  const useCatalogs = vi.fn();
  const value: ExperienceUiSession = {
    context: { role: 'display', experienceKey } as ExperienceUiContext,
    useCatalogs,
    close,
  };
  return { value, close, useCatalogs };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('loadExperienceUi', () => {
  it('only calls the loader of the requested experience', async () => {
    const mount: MountExperienceUi = () => () => undefined;
    const probe = vi.fn(() => Promise.resolve({ mount }));
    const other = vi.fn(() => Promise.resolve({ mount }));
    await expect(
      loadExperienceUi({ 'vuoo.probe': probe, 'vuoo.other': other }, 'vuoo.probe'),
    ).resolves.toBe(mount);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
  });

  it('experience outside the registry, including a prototype key: UNKNOWN_EXPERIENCE', async () => {
    for (const key of ['vuoo.nada', 'constructor', '__proto__']) {
      await expect(loadExperienceUi({}, key)).rejects.toMatchObject({
        code: 'UNKNOWN_EXPERIENCE',
      });
    }
  });

  it('entrypoint without `mount`: INVALID_ENTRYPOINT', async () => {
    const registry: ExperienceUiRegistry = { 'vuoo.probe': () => Promise.resolve({ mount: 1 }) };
    await expect(loadExperienceUi(registry, 'vuoo.probe')).rejects.toBeInstanceOf(
      ExperienceUiLoadError,
    );
  });
});

describe('mountExperienceUi', () => {
  it('mounts after loading and unmounts by closing the session', async () => {
    const unmount = vi.fn();
    const mount = vi.fn<MountExperienceUi>(() => unmount);
    const { value, close } = session();
    const stop = mountExperienceUi(
      element,
      { 'vuoo.probe': () => Promise.resolve({ mount }) },
      value,
    );
    await flush();
    expect(mount).toHaveBeenCalledWith(element, value.context);
    stop();
    expect(unmount).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    stop();
    expect(unmount).toHaveBeenCalledTimes(1);
  });

  it('unmounting before loading ends: the interface is never mounted', async () => {
    const loading = deferred<{ mount: MountExperienceUi }>();
    const mount = vi.fn<MountExperienceUi>(() => () => undefined);
    const { value, close } = session();
    const stop = mountExperienceUi(element, { 'vuoo.probe': () => loading.promise }, value);
    stop();
    loading.resolve({ mount });
    await flush();
    expect(mount).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('failures to load, mount or unmount go to onError', async () => {
    const onError = vi.fn();
    mountExperienceUi(element, {}, session('vuoo.nada').value, { onError });
    await flush();
    expect(onError).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: 'UNKNOWN_EXPERIENCE' }),
    );

    const broken = new Error('mount quebrou');
    mountExperienceUi(
      element,
      {
        'vuoo.probe': () =>
          Promise.resolve({
            mount: () => {
              throw broken;
            },
          }),
      },
      session().value,
      { onError },
    );
    await flush();
    expect(onError).toHaveBeenLastCalledWith(broken);

    const failing = new Error('unmount quebrou');
    const { value, close } = session();
    const stop = mountExperienceUi(
      element,
      {
        'vuoo.probe': () =>
          Promise.resolve({
            mount: () => () => {
              throw failing;
            },
          }),
      },
      value,
      { onError },
    );
    await flush();
    stop();
    expect(onError).toHaveBeenLastCalledWith(failing);
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('mountExperienceUi: catalogs (ADR-0011)', () => {
  it('hands the module catalogs to the session before calling mount', async () => {
    const { value, useCatalogs } = session();
    const order: string[] = [];
    useCatalogs.mockImplementation(() => order.push('catalogs'));
    const catalogs = {
      'en-GB': { 'probe.title': 'Probe' },
      'pt-BR': { 'probe.title': 'Probe [pt-BR]' },
    };
    const mount: MountExperienceUi = () => {
      order.push('mount');
      return () => undefined;
    };
    mountExperienceUi(element, { 'vuoo.probe': () => Promise.resolve({ mount, catalogs }) }, value);
    await flush();
    expect(useCatalogs).toHaveBeenCalledWith(catalogs);
    expect(order).toEqual(['catalogs', 'mount']);
  });
});
