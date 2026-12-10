// Tic-Tac-Crazy Arena: the same game with a big screen (`presentation.display: required`), so a room can host a crowd.
// The creator watches the Display and everyone else plays on a phone. It is a second experience of this package,
// built from the first one: same rules and server, the namespace renamed at the edges (see `namespace.ts`).
import { defineExperience, SDK_VERSION, type PresentationDisplay } from '@vuoo/experience-sdk';

import { type GameConfiguration } from '../contracts.js';
import { tictaccrazyExperience } from '../index.js';
import { createGame, type GameOptions } from '../server/game.js';
import { toArenaType, toGameType } from './namespace.js';

/** The Arena always has a big screen: the platform shows it on the creator's screen and pairs more Displays. */
export const ARENA_DISPLAY = 'required' as PresentationDisplay;

const rename = <T>(declarations: Record<string, T>): Record<string, T> =>
  Object.fromEntries(
    Object.entries(declarations).map(([type, value]) => [toArenaType(type), value]),
  );

export function defineArena(options: GameOptions = {}) {
  const game = tictaccrazyExperience;
  return defineExperience<GameConfiguration>({
    manifest: {
      key: 'vuoo.tictacarena',
      name: 'Tic-Tac-Crazy Arena',
      version: '0.1.0',
      sdkVersion: SDK_VERSION,
      locales: ['pt-BR', 'en-GB'],
      catalog: {
        title: 'tictacarena.catalog.title',
        description: 'tictacarena.catalog.description',
        icon: 'assets/icon.svg',
        players: { min: 2, max: 8 },
        order: 101,
        visibility: 'listed',
      },
      description:
        'Tic-Tac-Crazy for a crowd on a big screen: the losing pair leaves for the queue.',
      presentation: { display: ARENA_DISPLAY, creator: 'display' },
      hostActions: (game.manifest.hostActions ?? []).map((action) => ({
        command: toArenaType(action.command),
        label: toArenaType(action.label),
        ...(action.confirm
          ? {
              confirm: {
                title: toArenaType(action.confirm.title),
                description: toArenaType(action.confirm.description),
                action: toArenaType(action.confirm.action),
              },
            }
          : {}),
      })),
      capabilities: ['multiplayer', 'controller'],
      entrypoints: { server: 'server', display: 'display', controller: 'controller' },
    },
    configurationSchema: game.configurationSchema,
    commands: rename(game.commands),
    events: rename(game.events),
    create: () => {
      const inner = createGame({ ...options, mode: 'arena' });
      return {
        ...inner,
        initialize: (context) =>
          inner.initialize({
            ...context,
            emit: (event) => context.emit({ ...event, type: toArenaType(event.type) }),
          }),
        handleCommand: (command) =>
          inner.handleCommand({ ...command, type: toGameType(command.type) }),
      };
    },
  });
}

export const tictacarenaExperience = defineArena();
