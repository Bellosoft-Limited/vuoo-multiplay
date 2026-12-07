// `display` entrypoint (docs/experience-sdk.md §10.1, ADR-0009): the big screen. The view is in `display-view.ts`.
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import type { BandejaPublicState } from '../contracts.js';
import { mountBandejaDisplay } from './display-view.js';

export const mount: MountExperienceUi = (element, context) =>
  mountBandejaDisplay(element, context as ExperienceUiContext<BandejaPublicState>);

export { catalogs } from '../catalogs.js';
