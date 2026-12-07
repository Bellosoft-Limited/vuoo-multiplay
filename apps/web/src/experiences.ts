import type { ExperienceUiRegistry } from '@vuoo/experience-sdk/client';

/**
 * Interfaces of the experiences (ADR-0009): `experienceKey ? import()` of an entrypoint. Vite generates one file per
 * experience, downloaded only when a room uses it; importing an entrypoint statically is forbidden by lint (docs/stack.md ?2).
 *
 * - `experienceUis`: the `controller` entrypoint, the player screen and its host mode (ADR-0008).
 * - `experienceDisplayUis`: the `display` entrypoint, the creator's big screen of a game that declares it (ADR-0008).
 */
export const experienceUis: ExperienceUiRegistry = {
  'vuoo.typeshot': () => import('@vuoo/typeshot/controller'),
  'vuoo.stackles': () => import('@vuoo/stackles/controller'),
  'vuoo.superautorama': () => import('@vuoo/superautorama/controller'),
  'vuoo.firewater': () => import('@vuoo/firewater/controller'),
};

export const experienceDisplayUis: ExperienceUiRegistry = {
  'vuoo.typeshot': () => import('@vuoo/typeshot/display'),
  'vuoo.stackles': () => import('@vuoo/stackles/display'),
  'vuoo.superautorama': () => import('@vuoo/superautorama/display'),
  'vuoo.firewater': () => import('@vuoo/firewater/display'),
};
