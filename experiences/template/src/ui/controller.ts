// `controller` entrypoint (docs/experience-sdk.md §10.1, ADR-0009, ADR-0008), loaded by the app through `import()` on
// demand: the phone of every player, and the creator's screen in host mode when there is no big screen.
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import type { TemplatePrivateState, TemplatePublicState } from '../contracts.js';
import { mountTemplateController } from './controller-view.js';

/**
 * Whether the phone also shows the shared view (total and ranking). Required without a big screen; with one, the
 * game decides (players may want the ranking in their hand).
 */
const SHARED_ON_PHONE = true;

export const mount: MountExperienceUi = (element, context) =>
  mountTemplateController(
    element,
    context as ExperienceUiContext<TemplatePublicState, TemplatePrivateState>,
    { shared: SHARED_ON_PHONE },
  );

export { catalogs } from '../catalogs.js';
