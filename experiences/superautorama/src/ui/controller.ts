// `controller` entrypoint (docs/experience-sdk.md §10.1, ADR-0009, ADR-0008), loaded by the app through a dynamic
// import: the player's phone, a throttle trigger (GDD §4, §7). Start and abort race are host actions offered in the
// room settings, so the phone shows no host controls (`SHARED_ON_PHONE = false`: the track is only on the big screen).
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import type { SuperautoramaPrivateState, SuperautoramaPublicState } from '../contracts.js';
import { mountSuperautoramaController } from './controller-view.js';

export const mount: MountExperienceUi = (element, context) =>
  mountSuperautoramaController(
    element,
    context as ExperienceUiContext<SuperautoramaPublicState, SuperautoramaPrivateState>,
  );

export { catalogs } from '../catalogs.js';
