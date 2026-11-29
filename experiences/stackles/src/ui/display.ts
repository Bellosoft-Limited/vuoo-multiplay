// `display` entrypoint of Stackles (docs/experience-sdk.md §10.1, ADR-0009), loaded by the app through a dynamic import: the big screen,
// which the room's creator watches (ADR-0008).
import type { MountExperienceUi } from '@vuoo/experience-sdk/client';

import { mountStacklesDisplay } from './display-view.js';

export const mount: MountExperienceUi = (element, context) =>
  mountStacklesDisplay(element, context);

export { catalogs } from '../catalogs.js';
