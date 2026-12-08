// `controller` entrypoint (docs/experience-sdk.md §10.1, ADR-0009, ADR-0008), loaded by the app through `import()` on
// demand: the phone of each player (GDD §4, §7). Start, next and restart level are host actions offered in the room
// settings, and the creator's screen is the big screen (`creator: 'display'`), so the phone shows no host controls.
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import type { FirewaterPrivateState, FirewaterPublicState } from '../contracts.js';
import { mountFirewaterController } from './controller-view.js';

/** The phone never shows the level (GDD §2): only the big screen does. */
export const SHARED_ON_PHONE = false;

export const mount: MountExperienceUi = (element, context) =>
  mountFirewaterController(
    element,
    context as ExperienceUiContext<FirewaterPublicState, FirewaterPrivateState>,
  );

export { catalogs } from '../catalogs.js';
