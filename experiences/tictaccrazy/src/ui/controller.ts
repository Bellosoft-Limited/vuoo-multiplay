// `controller` entrypoint (docs/experience-sdk.md §10.1, ADR-0009, ADR-0008), loaded by the app through `import()` on
// demand: the screen of every player, and the creator's screen in host mode (there is no big screen).
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import type { GamePrivateState, GamePublicState } from '../contracts.js';
import { mountGameController } from './controller-view.js';

export const mount: MountExperienceUi = (element, context) =>
  mountGameController(element, context as ExperienceUiContext<GamePublicState, GamePrivateState>);

export { catalogs } from '../catalogs.js';
