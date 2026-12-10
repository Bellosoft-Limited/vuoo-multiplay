import type { ConfigEditorRegistry, ExperienceUiRegistry } from '@vuoo/experience-sdk/client';

/**
 * Interfaces of the experiences (ADR-0009): `experienceKey → import()` of an entrypoint. Vite generates one file per
 * experience, downloaded only when a room uses it; importing an entrypoint statically is forbidden by lint (docs/stack.md §2).
 *
 * - `experienceUis`: the `controller` entrypoint, the player screen and its host mode (ADR-0008).
 * - `experienceDisplayUis`: the `display` entrypoint, the creator's big screen of a game that declares it (ADR-0008).
 * - `experienceConfigEditors`: the `editors` entrypoint, the configuration field editors of the room creation form
 *   (ADR-0017); only for games whose `configurationSchema` names an editor (`x-vuoo-editor`).
 */
export const experienceUis: ExperienceUiRegistry = {
  'vuoo.typeshot': () => import('@vuoo/typeshot/controller'),
  'vuoo.stackles': () => import('@vuoo/stackles/controller'),
  'vuoo.tictaccrazy': () => import('@vuoo/tictaccrazy/controller'),
  'vuoo.tictacarena': () => import('@vuoo/tictaccrazy/arena-controller'),
  'vuoo.superautorama': () => import('@vuoo/superautorama/controller'),
  'vuoo.bandeja': () => import('@vuoo/bandeja/controller'),
  'vuoo.firewater': () => import('@vuoo/firewater/controller'),
};

export const experienceDisplayUis: ExperienceUiRegistry = {
  'vuoo.typeshot': () => import('@vuoo/typeshot/display'),
  'vuoo.stackles': () => import('@vuoo/stackles/display'),
  'vuoo.superautorama': () => import('@vuoo/superautorama/display'),
  'vuoo.bandeja': () => import('@vuoo/bandeja/display'),
  'vuoo.firewater': () => import('@vuoo/firewater/display'),
  'vuoo.tictacarena': () => import('@vuoo/tictaccrazy/arena-display'),
};

export const experienceConfigEditors: ConfigEditorRegistry = {
  'vuoo.superautorama': () => import('@vuoo/superautorama/editors'),
  'vuoo.bandeja': () => import('@vuoo/bandeja/editors'),
  'vuoo.firewater': () => import('@vuoo/firewater/editors'),
};
