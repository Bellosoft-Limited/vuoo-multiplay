import type { ExperienceUiSession } from './experience-client.js';
import type { ExperienceUiModule, MountExperienceUi } from './ui.js';

/**
 * Interface registry of each web app (ADR-0009): `experienceKey → () => import(...)` of that app's entrypoint.
 * Vite generates one file per experience, downloaded only when the room uses the experience.
 */
export type ExperienceUiLoader = () => Promise<unknown>;
export type ExperienceUiRegistry = Readonly<Record<string, ExperienceUiLoader>>;

export type ExperienceUiLoadErrorCode = 'UNKNOWN_EXPERIENCE' | 'INVALID_ENTRYPOINT';

/** Shell failure to find or load the interface; never comes from the server. */
export class ExperienceUiLoadError extends Error {
  override readonly name = 'ExperienceUiLoadError';

  constructor(
    readonly code: ExperienceUiLoadErrorCode,
    readonly experienceKey: string,
  ) {
    super(`${code}: ${experienceKey}`);
  }
}

function isUiModule(value: unknown): value is ExperienceUiModule {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { mount?: unknown }).mount === 'function'
  );
}

/** Downloads the experience entrypoint through the app's registry and checks that it exports `mount`. */
export async function loadExperienceUiModule(
  registry: ExperienceUiRegistry,
  experienceKey: string,
): Promise<ExperienceUiModule> {
  // `hasOwn`: a key such as `constructor` must not fall into the object's prototype.
  const load = Object.hasOwn(registry, experienceKey) ? registry[experienceKey] : undefined;
  if (!load) throw new ExperienceUiLoadError('UNKNOWN_EXPERIENCE', experienceKey);
  const loaded = await load();
  if (!isUiModule(loaded)) throw new ExperienceUiLoadError('INVALID_ENTRYPOINT', experienceKey);
  return loaded;
}

/** Same as `loadExperienceUiModule`, but only the `mount` function. */
export async function loadExperienceUi(
  registry: ExperienceUiRegistry,
  experienceKey: string,
): Promise<MountExperienceUi> {
  return (await loadExperienceUiModule(registry, experienceKey)).mount;
}

export interface MountExperienceOptions {
  /** Failure to load, mount or unmount; the shell shows its own notice. */
  onError?: (error: unknown) => void;
}

/**
 * Loads the session's experience entrypoint and mounts it in `element`. Returns the unmount function, which also works
 * before loading finishes (the interface is never mounted) and closes the session, releasing
 * the listeners the interface may have left behind.
 */
export function mountExperienceUi(
  element: HTMLElement,
  registry: ExperienceUiRegistry,
  session: ExperienceUiSession,
  options: MountExperienceOptions = {},
): () => void {
  let active = true;
  let unmount: (() => void) | null = null;
  const report = (error: unknown) => {
    options.onError?.(error);
  };

  const { context } = session;
  loadExperienceUiModule(registry, context.experienceKey).then(
    (module) => {
      if (!active) return;
      try {
        // The experience catalogs reach `context.t` before the interface draws its first text.
        session.useCatalogs(module.catalogs);
        const result: unknown = module.mount(element, context);
        if (typeof result !== 'function') {
          throw new ExperienceUiLoadError('INVALID_ENTRYPOINT', context.experienceKey);
        }
        unmount = result as () => void;
      } catch (error) {
        report(error);
      }
    },
    (error: unknown) => {
      if (active) report(error);
    },
  );

  return () => {
    if (!active) return;
    active = false;
    const current = unmount;
    unmount = null;
    try {
      current?.();
    } catch (error) {
      report(error);
    } finally {
      session.close();
    }
  };
}
