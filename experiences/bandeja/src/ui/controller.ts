// `controller` entrypoint (docs/experience-sdk.md §10.1, ADR-0009, ADR-0008), loaded by the app through `import()` on
// demand: the phone of every player, and the creator's screen in host mode when there is no big screen.
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import type { BandejaPrivateState, BandejaPublicState } from '../contracts.js';
import { mountBandejaController } from './controller-view.js';

/** The phone does not show the shared view: the pair looks at the big screen together (GDD §7). */
const SHARED_ON_PHONE = false;

export const mount: MountExperienceUi = (element, context) =>
  mountBandejaController(
    element,
    context as ExperienceUiContext<BandejaPublicState, BandejaPrivateState>,
    { shared: SHARED_ON_PHONE },
  );

export { catalogs } from '../catalogs.js';
