// `controller` entrypoint of Stackles (docs/experience-sdk.md §10.1, ADR-0009, ADR-0008), loaded by the app through a dynamic import: the
// player's phone. Level start and restart are host actions offered in the room settings (ADR-0008).
import type { MountExperienceUi } from '@vuoo/experience-sdk/client';

import { mountStacklesController } from './controller-view.js';

export const mount: MountExperienceUi = (element, context) =>
  mountStacklesController(element, context);

export { catalogs } from '../catalogs.js';
