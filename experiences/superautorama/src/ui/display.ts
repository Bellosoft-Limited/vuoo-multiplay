// `display` entrypoint (docs/experience-sdk.md §10.1, ADR-0009), loaded by the app through a dynamic import: the big
// screen with the track, which the room's creator watches (GDD §7).
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import type { SuperautoramaPublicState } from '../contracts.js';
import { mountSuperautoramaDisplay } from './display-view.js';

export const mount: MountExperienceUi = (element, context) =>
  mountSuperautoramaDisplay(element, context as ExperienceUiContext<SuperautoramaPublicState>);

export { catalogs } from '../catalogs.js';
