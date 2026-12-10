import type { ExperienceUiRegistry } from '@vuoo/experience-sdk/client';

/**
 * `display` interfaces of the experiences (ADR-0009): `experienceKey → import()` of the entrypoint. Vite generates
 * one file per experience, downloaded only when the room uses that experience. Importing the entrypoint
 * statically is forbidden by lint (docs/stack.md §2).
 */
export const experienceUis: ExperienceUiRegistry = {
  'vuoo.typeshot': () => import('@vuoo/typeshot/display'),
  'vuoo.stackles': () => import('@vuoo/stackles/display'),
  'vuoo.superautorama': () => import('@vuoo/superautorama/display'),
  'vuoo.bandeja': () => import('@vuoo/bandeja/display'),
  'vuoo.firewater': () => import('@vuoo/firewater/display'),
  'vuoo.tictacarena': () => import('@vuoo/tictaccrazy/arena-display'),
};
