import type { Locale } from '@vuoo/contracts';
import type { Catalogs, Translator } from '@vuoo/i18n';

import { CONFIG_EDITOR_META_KEY, configEditorName } from '../config-editor-name.js';
import { ExperienceUiLoadError, type ExperienceUiRegistry } from './mount.js';
import { createExperienceTranslator } from './translation.js';

// Configuration field editors (SDK 1.6, ADR-0017; any field but a yes-or-no one from SDK 1.8, ADR-0021;
// docs/experience-sdk.md §11.1). A field of the `configurationSchema` may name an editor with
// `.meta({ [CONFIG_EDITOR_META_KEY]: '<name>' })`; the room-creation form then mounts the experience's editor of that
// name in place of its input. The editor only helps to fill the field: it runs in the creator's browser (untrusted,
// like every interface), and the server alone validates the configuration.

export { CONFIG_EDITOR_META_KEY, configEditorName };

/** A snapshot of the other form fields, already parsed, for an editor whose field depends on them. */
export type ConfigEditorValues = Readonly<Record<string, unknown>>;

export interface ConfigEditorContext {
  /** Locale the form is shown in (the creator's interface language, not the room locale). */
  readonly locale: Locale;
  /**
   * Translator over the catalogs the editors module exports, merged with the platform `common` and `ui` namespaces,
   * resolved for `locale`; the same fallbacks as an interface's `context.t`.
   */
  readonly t: Translator;
  /** Name of the configuration field being edited. */
  readonly field: string;
  /**
   * The field's current value as the form parses it: JSON for a field the form shows as JSON, a string for text and
   * options, a number for numbers; `undefined` when it is empty or does not parse.
   */
  readonly value: unknown;
  /**
   * Sets the field's value (`undefined` empties it): any JSON value for a JSON field, a string or a number for the
   * others. The form keeps it and sends it with the others; the server validates it when the room is created.
   */
  onChange(value: unknown): void;
  /** The other fields of the form as parsed now (a field that does not parse is absent). */
  getValues(): ConfigEditorValues;
  /** Called after any other field changes; returns the function that stops listening. */
  subscribe(listener: () => void): () => void;
}

/** Draws the editor in `element` and returns the unmount function, which removes everything it created. */
export type MountConfigEditor = (element: HTMLElement, context: ConfigEditorContext) => () => void;

/** What the `editors` entrypoint of an experience exports. */
export interface ConfigEditorModule {
  /** Editors by the name used in the schema's `x-vuoo-editor`. */
  editors: Readonly<Record<string, MountConfigEditor>>;
  /** Catalogs of the experience, one per locale; merged into `context.t`. */
  catalogs?: Catalogs;
}

/**
 * Editors registry of the web app: `experienceKey → () => import('@vuoo/<game>/editors')`, only for the experiences
 * that ship editors. Same shape and loading rules as the interface registries (ADR-0009).
 */
export type ConfigEditorRegistry = ExperienceUiRegistry;

function isConfigEditorModule(value: unknown): value is ConfigEditorModule {
  if (typeof value !== 'object' || value === null) return false;
  const { editors } = value as { editors?: unknown };
  return (
    typeof editors === 'object' &&
    editors !== null &&
    !Array.isArray(editors) &&
    Object.values(editors).every((editor) => typeof editor === 'function')
  );
}

/**
 * Downloads the experience's `editors` entrypoint through the app's registry and checks that it exports `editors`, an
 * object of functions. `UNKNOWN_EXPERIENCE` when the registry has no entry; `INVALID_ENTRYPOINT` otherwise.
 */
export async function loadConfigEditorModule(
  registry: ConfigEditorRegistry,
  experienceKey: string,
): Promise<ConfigEditorModule> {
  // `hasOwn`: a key such as `constructor` must not fall into the object's prototype.
  const load = Object.hasOwn(registry, experienceKey) ? registry[experienceKey] : undefined;
  if (!load) throw new ExperienceUiLoadError('UNKNOWN_EXPERIENCE', experienceKey);
  const loaded = await load();
  if (!isConfigEditorModule(loaded)) {
    throw new ExperienceUiLoadError('INVALID_ENTRYPOINT', experienceKey);
  }
  return loaded;
}

/** What the form gives to `mountConfigEditor`: the context without `t`, which the SDK builds from the module. */
export type ConfigEditorSource = Omit<ConfigEditorContext, 't'>;

export interface MountConfigEditorOptions {
  /**
   * Failure to load, find or mount the editor, or of its unmount: the form falls back to its generic input. A module
   * without the named editor is `INVALID_ENTRYPOINT`.
   */
  onError?: (error: unknown) => void;
}

/**
 * Loads the experience's editors module and mounts the editor `editor` in `element`. Returns the unmount function, which
 * also works before loading finishes (the editor is never mounted). After unmounting, `onChange` from the editor is
 * ignored and the listeners it left in `subscribe` are released.
 */
export function mountConfigEditor(
  element: HTMLElement,
  registry: ConfigEditorRegistry,
  experienceKey: string,
  editor: string,
  source: ConfigEditorSource,
  options: MountConfigEditorOptions = {},
): () => void {
  let active = true;
  let unmount: (() => void) | null = null;
  const releases = new Set<() => void>();
  const report = (error: unknown) => {
    options.onError?.(error);
  };

  loadConfigEditorModule(registry, experienceKey).then(
    (module) => {
      if (!active) return;
      try {
        const mount = Object.hasOwn(module.editors, editor) ? module.editors[editor] : undefined;
        if (!mount) throw new ExperienceUiLoadError('INVALID_ENTRYPOINT', experienceKey);
        const context: ConfigEditorContext = {
          locale: source.locale,
          t: createExperienceTranslator(source.locale, module.catalogs),
          field: source.field,
          get value() {
            return source.value;
          },
          onChange(value) {
            if (active) source.onChange(value);
          },
          getValues: () => source.getValues(),
          subscribe(listener) {
            if (!active) return () => undefined;
            const release = source.subscribe(listener);
            releases.add(release);
            return () => {
              if (releases.delete(release)) release();
            };
          },
        };
        const result: unknown = mount(element, context);
        if (typeof result !== 'function') {
          throw new ExperienceUiLoadError('INVALID_ENTRYPOINT', experienceKey);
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
      for (const release of releases) release();
      releases.clear();
    }
  };
}
