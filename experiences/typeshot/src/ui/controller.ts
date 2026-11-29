// `controller` entrypoint of TypeShot (docs/experience-sdk.md §10.1, ADR-0009, ADR-0008), loaded by the app through `import()` on demand:
// the player screen for a participant and "New round" for the room owner, both when the owner also plays.
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import type { TypeshotPrivateState, TypeshotPublicState } from '../contracts.js';
import { mountTypeshotController } from './controller-view.js';

export const mount: MountExperienceUi = (element, context) =>
  mountTypeshotController(
    element,
    context as ExperienceUiContext<TypeshotPublicState, TypeshotPrivateState>,
  );

export { catalogs } from '../catalogs.js';
