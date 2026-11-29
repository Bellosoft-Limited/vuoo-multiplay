// `display` entrypoint of TypeShot (docs/experience-sdk.md §10.1, ADR-0009), loaded by the app through `import()` on demand.
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import type { TypeshotPublicState } from '../contracts.js';
import { mountTypeshotDisplay } from './display-view.js';

export const mount: MountExperienceUi = (element, context) =>
  mountTypeshotDisplay(element, context as ExperienceUiContext<TypeshotPublicState>);

export { catalogs } from '../catalogs.js';
