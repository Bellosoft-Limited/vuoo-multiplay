// `display` entrypoint of the Arena (docs/experience-sdk.md §10.1): the big screen. The view is in `display-view.ts`.
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import type { GamePublicState } from '../contracts.js';
import { mountArenaDisplay } from './display-view.js';

export const mount: MountExperienceUi = (element, context) =>
  mountArenaDisplay(element, context as ExperienceUiContext<GamePublicState>);

export { catalogs } from '../arena/catalogs.js';
