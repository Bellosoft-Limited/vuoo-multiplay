// `controller` entrypoint (docs/experience-sdk.md §10.1, ADR-0009, ADR-0008), loaded by the app through `import()` on
// demand: the phone of each player. The phone does not show the panel: the pair looks at the big screen (GDD §7).
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import type { BandejaPrivateState, BandejaPublicState } from '../contracts.js';
import { mountBandejaController } from './controller-view.js';

export const mount: MountExperienceUi = (element, context) =>
  mountBandejaController(
    element,
    context as ExperienceUiContext<BandejaPublicState, BandejaPrivateState>,
  );

export { catalogs } from '../catalogs.js';
