// Tic-Tac-Crazy: tic-tac-toe where every move pushes the whole line (docs/guides/adding-a-game.md). Players join a
// lobby, pick a side and take turns pushing their mark in from the edges of a 4 x 4 board; four in a row wins.
import { defineExperience, SDK_VERSION, type PresentationDisplay } from '@vuoo/experience-sdk';

import {
  chooseSidePayloadSchema,
  emptyPayloadSchema,
  GAME_COMMANDS,
  GAME_EVENTS,
  gameConfigurationSchema,
  matchStartedPayloadSchema,
  moveMadePayloadSchema,
  pushPayloadSchema,
  setModePayloadSchema,
  botLevelPayloadSchema,
  hintPayloadSchema,
  powerPayloadSchema,
  reactionPayloadSchema,
  botPayloadSchema,
  placePayloadSchema,
  setGamePayloadSchema,
  setMoveLimitPayloadSchema,
  setPushStylePayloadSchema,
  setTurnTimePayloadSchema,
  setSizePayloadSchema,
  type GameConfiguration,
} from './contracts.js';
import { isValidMoveLimit } from './rules/match.js';
import { createGame, type GameOptions } from './server/game.js';

export * from './contracts.js';
export * from './rules/board.js';
export * from './rules/match.js';
export * from './rules/series.js';
export { createGame, type GameOptions } from './server/game.js';
export { catalogs, type GameKey } from './catalogs.js';

/**
 * Whether the game has a big screen (ADR-0008, ADR-0016): `none`. Every player has the whole game on their own
 * screen, with mouse or keyboard, and the creator opens the same screen in host mode.
 */
export const DISPLAY = 'none' as PresentationDisplay;

/** The room configuration plus the pairs the lobby itself refuses: Powers in the Arena, a limit out of range. */
const configurationSchema = gameConfigurationSchema.superRefine((config, ctx) => {
  if (config.game === 'powers' && config.mode === 'arena') {
    ctx.addIssue({ code: 'custom', path: ['game'], message: 'the Arena has no Powers game' });
  }
  if (config.moveLimit !== 0 && !isValidMoveLimit(config.moveLimit, config.game)) {
    ctx.addIssue({ code: 'custom', path: ['moveLimit'], message: 'move limit out of range' });
  }
});

export function defineGame(options: GameOptions = {}) {
  return defineExperience<GameConfiguration>({
    manifest: {
      key: 'vuoo.tictaccrazy',
      name: 'Tic-Tac-Crazy',
      version: '0.1.0',
      sdkVersion: SDK_VERSION,
      locales: ['pt-BR', 'en-GB'],
      catalog: {
        title: 'tictaccrazy.catalog.title',
        description: 'tictaccrazy.catalog.description',
        icon: 'assets/icon.svg',
        players: { min: 2, max: 8 },
        order: 100,
        visibility: 'listed',
      },
      description: 'Tic-tac-toe where every move pushes the whole line. Four in a row wins.',
      presentation: { display: DISPLAY },
      hostActions: [
        { command: GAME_COMMANDS.start, label: 'tictaccrazy.host.start' },
        { command: GAME_COMMANDS.nextMatch, label: 'tictaccrazy.host.nextMatch' },
        {
          command: GAME_COMMANDS.restart,
          label: 'tictaccrazy.host.restart',
          confirm: {
            title: 'tictaccrazy.host.restartConfirmTitle',
            description: 'tictaccrazy.host.restartConfirmBody',
            action: 'tictaccrazy.host.restartConfirm',
          },
        },
        {
          command: GAME_COMMANDS.backToLobby,
          label: 'tictaccrazy.host.backToLobby',
          confirm: {
            title: 'tictaccrazy.host.backToLobbyConfirmTitle',
            description: 'tictaccrazy.host.backToLobbyConfirmBody',
            action: 'tictaccrazy.host.backToLobbyConfirm',
          },
        },
      ],
      capabilities: ['multiplayer', 'controller'],
      entrypoints: { server: 'server', controller: 'controller' },
    },
    configurationSchema,
    // The Runtime refuses a disallowed role and a payload outside the schema before the game sees it. Match control
    // (start, restart, back to the lobby) is open to the room host of the settings and to participants, but the game
    // lets only the game host, the first seat, through. A connection that has both rights acts as a participant.
    commands: {
      [GAME_COMMANDS.chooseSide]: { actors: ['participant'], payload: chooseSidePayloadSchema },
      [GAME_COMMANDS.push]: { actors: ['participant'], payload: pushPayloadSchema },
      [GAME_COMMANDS.start]: { actors: ['host', 'participant'], payload: emptyPayloadSchema },
      [GAME_COMMANDS.setMode]: { actors: ['participant'], payload: setModePayloadSchema },
      [GAME_COMMANDS.setMoveLimit]: { actors: ['participant'], payload: setMoveLimitPayloadSchema },
      [GAME_COMMANDS.setGame]: { actors: ['participant'], payload: setGamePayloadSchema },
      [GAME_COMMANDS.place]: { actors: ['participant'], payload: placePayloadSchema },
      [GAME_COMMANDS.addBot]: { actors: ['participant'], payload: botPayloadSchema },
      [GAME_COMMANDS.setBotLevel]: { actors: ['participant'], payload: botLevelPayloadSchema },
      [GAME_COMMANDS.sendReaction]: { actors: ['participant'], payload: reactionPayloadSchema },
      [GAME_COMMANDS.setHint]: { actors: ['participant'], payload: hintPayloadSchema },
      [GAME_COMMANDS.usePower]: { actors: ['participant'], payload: powerPayloadSchema },
      [GAME_COMMANDS.removeBot]: { actors: ['participant'], payload: botPayloadSchema },
      [GAME_COMMANDS.setTurnTime]: { actors: ['participant'], payload: setTurnTimePayloadSchema },
      [GAME_COMMANDS.setPushStyle]: { actors: ['participant'], payload: setPushStylePayloadSchema },
      [GAME_COMMANDS.setSize]: { actors: ['participant'], payload: setSizePayloadSchema },
      [GAME_COMMANDS.nextMatch]: { actors: ['host', 'participant'], payload: emptyPayloadSchema },
      [GAME_COMMANDS.restart]: { actors: ['host', 'participant'], payload: emptyPayloadSchema },
      [GAME_COMMANDS.backToLobby]: { actors: ['host', 'participant'], payload: emptyPayloadSchema },
    },
    events: {
      [GAME_EVENTS.matchStarted]: { payload: matchStartedPayloadSchema },
      [GAME_EVENTS.moveMade]: { payload: moveMadePayloadSchema },
    },
    create: () => createGame(options),
  });
}

export const tictaccrazyExperience = defineGame();
