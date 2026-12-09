// `controller` entrypoint of the Arena: the phones play the same screens as Tic-Tac-Crazy; only the commands go out in
// the Arena namespace (`arena/namespace.ts`).
import type { ExperienceUiContext, MountExperienceUi } from '@vuoo/experience-sdk/client';

import { toArenaType } from '../arena/namespace.js';
import type { GamePrivateState, GamePublicState } from '../contracts.js';
import { mountGameController } from './controller-view.js';

export const mount: MountExperienceUi = (element, context) => {
  const game = context as ExperienceUiContext<GamePublicState, GamePrivateState>;
  return mountGameController(element, {
    ...game,
    sendCommand: (type, payload) => game.sendCommand(toArenaType(type), payload),
  });
};

export { catalogs } from '../arena/catalogs.js';
