// Tic-Tac-Crazy contracts under the `tictaccrazy.*` namespace: configuration, commands, events and states.
// Schemas and types only, no game rules: UIs import from here without pulling in server code.
import { CONFIG_OPTION_LABELS_META_KEY } from '@vuoo/experience-sdk';
import { z } from 'zod';

import { type Cell, type Edge, type PushStyle, type Team } from './rules/board.js';
import {
  MAX_BOARD_SIZE,
  GHOST_MOVE_LIMIT_MAX,
  GHOST_MOVE_LIMIT_MIN,
  MOVE_LIMIT_STEP,
  type BoardSize,
  type StartRefusal,
} from './rules/match.js';
import { BOT_LEVELS, type BotLevel } from './rules/bot.js';
import { GAME_KINDS, type GameKind } from './rules/ghost.js';
import { POWERS, type Power, type TeamPowers } from './rules/powers.js';
import type { SeriesMode } from './rules/series.js';

/** Who runs the lobby: the players (the first seat picks the rules and starts) or the room admin alone. */
export const CONTROLS = ['players', 'admin'] as const;
export type Control = (typeof CONTROLS)[number];

const SERIES_MODE_VALUES = ['single', 'bestOf3', 'arena'] as const;
const SIZE_VALUES = ['3', '4', '5'] as const;
const PUSH_STYLE_VALUES = ['classic', 'sliding'] as const;
/** The turn time of the room form: a word for normal turns, then the seconds of the fast mode. */
const TURN_TIME_VALUES = ['normal', '3', '5', '8'] as const;

/** The form texts of a configuration field: catalog keys (ADR-0018). */
const formText = (field: string) => ({
  title: `tictaccrazy.config.${field}.title`,
  description: `tictaccrazy.config.${field}.description`,
});

/** The catalog key of the label of each option of an enum field. */
const optionLabels = (field: string, options: readonly string[]) => ({
  [CONFIG_OPTION_LABELS_META_KEY]: Object.fromEntries(
    options.map((option) => [option, `tictaccrazy.config.${field}.option.${option}`]),
  ),
});

/**
 * Experience configuration, flat so the room form can render it. Every field starts as the lobby does by default, so
 * an empty configuration leaves the match to the room admin. With `control: 'admin'` (the default) the rules below are
 * fixed by the admin and the players cannot change them or start; with `players` they are only where the lobby starts.
 */
export const gameConfigurationSchema = z.strictObject({
  control: z
    .enum(CONTROLS)
    .default('admin')
    .meta({ ...formText('control'), ...optionLabels('control', CONTROLS) }),
  game: z
    .enum(GAME_KINDS)
    .default('push')
    .meta({ ...formText('game'), ...optionLabels('game', GAME_KINDS) }),
  mode: z
    .enum(SERIES_MODE_VALUES)
    .default('single')
    .meta({ ...formText('mode'), ...optionLabels('mode', SERIES_MODE_VALUES) }),
  size: z
    .enum(SIZE_VALUES)
    .default('4')
    .meta({ ...formText('size'), ...optionLabels('size', SIZE_VALUES) }),
  pushStyle: z
    .enum(PUSH_STYLE_VALUES)
    .default('classic')
    .meta({ ...formText('pushStyle'), ...optionLabels('pushStyle', PUSH_STYLE_VALUES) }),
  turnTime: z
    .enum(TURN_TIME_VALUES)
    .default('normal')
    .meta({ ...formText('turnTime'), ...optionLabels('turnTime', TURN_TIME_VALUES) }),
  /** Moves per team: 0 for no limit, otherwise an even number (6 to 30 when pushing, 2 to 100 in the Ghost game). */
  moveLimit: z
    .int()
    .min(0)
    .max(GHOST_MOVE_LIMIT_MAX)
    .refine((value) => value === 0 || value % MOVE_LIMIT_STEP === 0)
    .default(0)
    .meta(formText('moveLimit')),
});
export type GameConfiguration = z.infer<typeof gameConfigurationSchema>;

/** The lobby settings a configuration starts the room with, in the shape the game keeps them. */
export function initialSettings(config: GameConfiguration): {
  game: GameKind;
  mode: SeriesMode;
  size: BoardSize;
  pushStyle: PushStyle;
  turnSeconds: number | null;
  moveLimit: number | null;
} {
  return {
    game: config.game,
    mode: config.mode,
    size: Number(config.size) as BoardSize,
    pushStyle: config.pushStyle,
    turnSeconds: config.turnTime === 'normal' ? null : Number(config.turnTime),
    moveLimit: config.moveLimit === 0 ? null : config.moveLimit,
  };
}

export const GAME_COMMANDS = {
  /** A participant picks a side in the lobby. */
  chooseSide: 'tictaccrazy.side.choose',
  /** Start the match with the sides picked in the lobby: the game host (first seat) or the room host. */
  start: 'tictaccrazy.match.start',
  /** The player of the turn pushes their mark in through an edge. */
  push: 'tictaccrazy.move.push',
  /** End the match (or leave the final screen) and go back to the lobby: the game host or the room host. */
  backToLobby: 'tictaccrazy.lobby.return',
  /** Start a new match at once with the same sides: the game host or the room host. */
  restart: 'tictaccrazy.match.restart',
  /** Pick single match or best of 3 in the lobby: the game host. */
  setMode: 'tictaccrazy.mode.set',
  /** Start the next match of a series after a result: the game host or the room host. */
  nextMatch: 'tictaccrazy.match.next',
  /** Pick the board size (3, 4 or 5) in the lobby: the game host. */
  setSize: 'tictaccrazy.size.set',
  /** Pick how marks enter the board (classic or sliding) in the lobby: the game host. */
  setPushStyle: 'tictaccrazy.push.set',
  /** Pick the moves each team may make, or no limit, in the lobby: the game host. */
  setMoveLimit: 'tictaccrazy.limit.set',
  /** Pick normal turns (20 s) or fast turns of 3, 5 or 8 s in the lobby: the game host. */
  setTurnTime: 'tictaccrazy.time.set',
  /** Add a bot to a side in the lobby: the game host. */
  /** Pick the game, Push-Push or Ghost, in the lobby: the game host. */
  setGame: 'tictaccrazy.game.set',
  /** Ghost: the player of the turn places their mark in an empty cell. */
  place: 'tictaccrazy.mark.place',
  addBot: 'tictaccrazy.bot.add',
  /** Pick how strong a bot plays (easy, normal or hard) in the lobby: the game host. */
  setBotLevel: 'tictaccrazy.bot.level',
  /** Remove the last bot added to a side in the lobby: the game host. */
  removeBot: 'tictaccrazy.bot.remove',
  /** Show a quick reaction to the whole room, at most one every 2 s per player. */
  sendReaction: 'tictaccrazy.reaction.send',
  /** Suggest a move to the partner whose turn it is: the other player of the team of the turn. */
  setHint: 'tictaccrazy.hint.set',
  /** Powers game: the team of the player of the turn uses its power, once, instead of a move. */
  usePower: 'tictaccrazy.power.use',
} as const;

export const GAME_EVENTS = {
  matchStarted: 'tictaccrazy.match.started',
  moveMade: 'tictaccrazy.move.made',
} as const;

/** Payload of commands that carry no data. Host actions always have an empty payload (ADR-0008). */
export const emptyPayloadSchema = z.strictObject({});

const sideSchema = z.enum(['X', 'O']);
const edgeSchema = z.enum(['left', 'right', 'top', 'bottom']);

/** `tictaccrazy.mode.set`: single match or best of 3. */
export const setModePayloadSchema = z.strictObject({
  mode: z.enum(['single', 'bestOf3', 'arena']),
});

/** `tictaccrazy.size.set`: 3 x 3, 4 x 4 or 5 x 5. */
export const setSizePayloadSchema = z.strictObject({
  size: z.union([z.literal(3), z.literal(4), z.literal(5)]),
});

/** `tictaccrazy.push.set`: classic or sliding push. */
export const setPushStylePayloadSchema = z.strictObject({ style: z.enum(['classic', 'sliding']) });

/**
 * `tictaccrazy.limit.set`: no limit, or an even number of moves per team. The schema takes the widest range (the Ghost
 * game's, 2 to 100); the server checks the range of the game that is picked (6 to 30 when pushing).
 */
export const setMoveLimitPayloadSchema = z.strictObject({
  limit: z
    .int()
    .min(GHOST_MOVE_LIMIT_MIN)
    .max(GHOST_MOVE_LIMIT_MAX)
    .refine((value) => value % MOVE_LIMIT_STEP === 0)
    .nullable(),
});

/** `tictaccrazy.time.set`: `null` for normal turns, or the seconds of a fast turn. */
export const setTurnTimePayloadSchema = z.strictObject({
  seconds: z.union([z.literal(3), z.literal(5), z.literal(8)]).nullable(),
});

/** `tictaccrazy.game.set`: pushing the line or the Ghost game. */
export const setGamePayloadSchema = z.strictObject({ game: z.enum(['push', 'ghost', 'powers']) });

/** `tictaccrazy.mark.place`: only the intention, an empty cell. The server decides what vanishes. */
export const placePayloadSchema = z.strictObject({
  cell: z
    .int()
    .min(0)
    .max(MAX_BOARD_SIZE * MAX_BOARD_SIZE - 1),
});

/** `tictaccrazy.bot.add` and `tictaccrazy.bot.remove`: the side the bot sits on. */
export const botPayloadSchema = z.strictObject({ side: sideSchema });

/** `tictaccrazy.bot.level`: the seat of the bot (its index in `players`) and the level to play at. */
export const botLevelPayloadSchema = z.strictObject({
  seat: z
    .number()
    .int()
    .min(0)
    .max(MAX_BOARD_SIZE * 4),
  level: z.enum(BOT_LEVELS),
});

/** The quick reactions, fixed so there is no free text to moderate. */
export const REACTIONS = ['like', 'wow', 'laugh', 'fire', 'oops', 'nice'] as const;
export type Reaction = (typeof REACTIONS)[number];

/** The least time between two reactions of the same player. */
export const REACTION_COOLDOWN_MS = 2_000;
/** How long a screen shows a reaction. */
export const REACTION_SHOWN_MS = 3_000;

/** `tictaccrazy.reaction.send`: one of the fixed reactions. */
export const reactionPayloadSchema = z.strictObject({ reaction: z.enum(REACTIONS) });

/** How long a hint stays on the partner's screen. */
export const HINT_SHOWN_MS = 5_000;

/** What a hint points at: an entry (push game) or a cell (Ghost game). */
export type Hint = { edge: Edge; index: number } | { cell: number };

/** `tictaccrazy.hint.set`: an entry or a cell. It changes no rule: the move is still the partner's to make. */
export const hintPayloadSchema = z.union([
  z.strictObject({
    edge: edgeSchema,
    index: z
      .int()
      .min(0)
      .max(MAX_BOARD_SIZE - 1),
  }),
  z.strictObject({
    cell: z
      .int()
      .min(0)
      .max(MAX_BOARD_SIZE * MAX_BOARD_SIZE - 1),
  }),
]);

const cellSchema = z
  .int()
  .min(0)
  .max(MAX_BOARD_SIZE * MAX_BOARD_SIZE - 1);
const entrySchema = z.strictObject({
  edge: edgeSchema,
  index: z
    .int()
    .min(0)
    .max(MAX_BOARD_SIZE - 1),
});

/**
 * `tictaccrazy.power.use`: the power and the targets the player picked (a rival cell, two cells, or two entries). The
 * server checks that it is the team's own, unused power and decides the result.
 */
export const powerPayloadSchema = z.discriminatedUnion('power', [
  z.strictObject({ power: z.literal('remove'), cell: cellSchema }),
  z.strictObject({ power: z.literal('swap'), cells: z.tuple([cellSchema, cellSchema]) }),
  z.strictObject({ power: z.literal('double'), entries: z.tuple([entrySchema, entrySchema]) }),
]);

/** `tictaccrazy.side.choose`: the side to join. The player never says who they are: the Runtime knows. */
export const chooseSidePayloadSchema = z.strictObject({ side: sideSchema });

/** `tictaccrazy.move.push`: only the intention, an edge and a row or column. The server decides the result. */
export const pushPayloadSchema = z.strictObject({
  edge: edgeSchema,
  index: z
    .int()
    .min(0)
    .max(MAX_BOARD_SIZE - 1),
});
export type PushPayload = z.infer<typeof pushPayloadSchema>;

/** `tictaccrazy.match.started` event: the team that opens. */
export const matchStartedPayloadSchema = z.strictObject({ first: sideSchema });

/** `tictaccrazy.move.made` event: the move that was applied, so screens can animate it. */
export const moveMadePayloadSchema = z.strictObject({
  team: sideSchema,
  /** The edge and the row or column of a push; `null` when a mark was placed in a cell (Ghost). */
  edge: edgeSchema.nullable(),
  index: z
    .int()
    .min(0)
    .max(MAX_BOARD_SIZE - 1)
    .nullable(),
  fallen: sideSchema.nullable(),
  /** Whether marks already on the line moved (false when the new mark slid over empty cells). */
  shifted: z.boolean(),
  /** Board index of the cell the new mark landed on. */
  landedAt: z
    .int()
    .min(0)
    .max(MAX_BOARD_SIZE * MAX_BOARD_SIZE - 1),
  /** Powers game: the power used instead of a normal move, or `null`. */
  power: z.enum(POWERS).nullable(),
  /** Ghost: the cell whose mark vanished with this move, or `null`. */
  vanished: z
    .int()
    .min(0)
    .max(MAX_BOARD_SIZE * MAX_BOARD_SIZE - 1)
    .nullable(),
});
export type MoveMadePayload = z.infer<typeof moveMadePayloadSchema>;

/** One seat in the room. No participant id: the public state goes to every screen and needs only what is shown. */
export interface PublicPlayer {
  nickname: string;
  /** The side picked in the lobby; `null` for someone who has not picked one or joined during a match. */
  side: Team | null;
  online: boolean;
  /** A bot played by the server; shown with a discreet label. */
  bot: boolean;
  /** How strong the bot plays; `null` for a person. */
  level: BotLevel | null;
}

export type Phase = 'lobby' | 'playing' | 'finished';

/** Public state (`updateState`): every screen receives it. */
export interface GamePublicState {
  phase: Phase;
  /** Board side: the one picked in the lobby, or the one of the match in progress. */
  size: BoardSize;
  /** Players in seat order; a player's index here is their id on screen. */
  players: PublicPlayer[];
  board: Cell[];
  /** Index in `players` of the player to move; `null` outside a match. */
  turn: number | null;
  /** The winning team and cells once the match ended. */
  winner: { team: Team; cells: number[] } | null;
  /** The kind of game the host picked in the lobby. */
  mode: SeriesMode;
  /** The score of the best-of-3 in progress; `null` in single matches and in the lobby. */
  series: {
    wins: Record<Team, number>;
    played: number;
    champion: Team | null;
    /** No more matches: a champion, or the most matches played (a drawn series). */
    over: boolean;
  } | null;
  /** The Arena in progress or picked in the lobby (seat indexes in `players`); `null` in the other modes. */
  arena: {
    /** The people waiting for the table, the next to play first. */
    queue: number[];
    /** Wins of each person, in the order of `players`. */
    wins: number[];
    /** The people with most wins, most first (at most five). */
    ranking: { seat: number; wins: number }[];
    /** Matches each team won in a row at the table. */
    streak: Record<Team, number>;
  } | null;
  /** Seconds per move of the fast mode picked in the lobby; `null` for normal turns (20 s). */
  turnSeconds: number | null;
  /** Moves each team may make, picked in the lobby; `null` without a limit. */
  moveLimit: number | null;
  /** Moves each team still has in the match; `null` without a limit or outside a match. */
  movesLeft: Record<Team, number> | null;
  /** The match ended with no winner (limit reached with the same marks on both sides, or a position repeated three times). */
  draw: boolean;
  /** Who runs the lobby: `admin` leaves the rules and the start to the room admin (room configuration). */
  control: Control;
  /** How the match ended; `null` while it runs and in the lobby. */
  endedBy: 'line' | 'limit' | 'repetition' | null;
  /** The game picked in the lobby: pushing the line or the Ghost game. */
  game: GameKind;
  /** Ghost: the cell whose mark vanishes if the team of the turn places another one; `null` otherwise. */
  vanishing: number | null;
  /** Push game: the entries the team of the turn may not use (it used one twice in a row); empty otherwise. */
  blockedEntries: { edge: Edge; index: number }[];
  /** Powers game: the power of each team and whether it was used; `null` in the other games. */
  powers: TeamPowers | null;
  /** How marks enter the board, picked in the lobby (Push-Push). */
  pushStyle: PushStyle;
  /** The last move applied in the current match. */
  lastMove: MoveMadePayload | null;
  /**
   * The last reaction of each player who sent one; `n` grows with every reaction, so a screen shows it once when
   * `n` changes and not again on later states.
   */
  reactions: { seat: number; reaction: Reaction; n: number }[];
  /** In the lobby, why the match cannot start yet; `null` when it can. */
  startRefusal: StartRefusal | null; /** Why the lobby was reached without the host asking (a match ended by inactivity); `null` otherwise. */
  notice: 'INACTIVITY' | null;
  /** Milliseconds left for the player to move, at the moment of publication; `null` outside a match. */
  turnEndsInMs: number | null;
}

/** Private state (`updateParticipantState`): only the phone of that participant receives it. */
export interface GamePrivateState {
  /** Index of this participant in the public `players`. */
  index: number;
  side: Team | null;
  /** Whether this participant is the game host: the first seat, who starts, restarts and leaves the match. */
  host: boolean;
  /** The move the player or their partner pointed at for the turn in progress; `null` when there is none. */
  hint: Hint | null;
}

export type {
  BoardSize,
  BotLevel,
  Cell,
  Edge,
  GameKind,
  Power,
  PushStyle,
  SeriesMode,
  Team,
  StartRefusal,
};
