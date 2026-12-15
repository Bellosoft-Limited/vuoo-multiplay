// Shared types of the player screen's building blocks.
import type { ExperienceUiContext } from '@vuoo/experience-sdk/client';

import type {
  BotLevel,
  Reaction,
  BoardSize,
  Edge,
  Hint,
  Power,
  GameKind,
  PushStyle,
  SeriesMode,
  Team,
} from '../contracts.js';

/** The power being aimed and the targets picked so far. */
export interface PowerPick {
  power: Power;
  cells: number[];
  entries: { edge: Edge; index: number }[];
}

export type Translate = ExperienceUiContext['t'];

/** The lobby settings a quick mode changes: only what differs from the room now. */
export interface PresetChanges {
  game?: GameKind;
  mode?: SeriesMode;
  size?: BoardSize;
  /** `null` for normal turns. */
  seconds?: number | null;
  /** `null` for no limit. */
  limit?: number | null;
}

/** What a screen can ask for. The view maps each one to a command (or to a confirmation first). */
export interface Actions {
  chooseSide: (side: Team) => void;
  addBot: (side: Team) => void;
  removeBot: (side: Team) => void;
  /** `seat` is the bot's index in the room's players. */
  chooseBotLevel: (seat: number, level: BotLevel) => void;
  /** Starts aiming the power of the team, cancels it, or reports a target tapped on the board. */
  startPower: (power: Power) => void;
  cancelPower: () => void;
  pickPowerTarget: (target: { cell: number } | { edge: Edge; index: number }) => void;
  /** Points the partner of the turn at an entry or a cell. */
  sendHint: (hint: Hint) => void;
  sendReaction: (reaction: Reaction) => void;
  push: (edge: Edge, index: number) => void;
  /** Ghost: places the mark of this player in an empty cell. */
  place: (cell: number) => void;
  chooseGame: (game: GameKind) => void;
  startMatch: () => void;
  chooseMode: (mode: SeriesMode) => void;
  chooseSize: (size: BoardSize) => void;
  choosePushStyle: (style: PushStyle) => void;
  /** `null` for normal turns. */
  chooseTurnTime: (seconds: number | null) => void;
  /** `null` for no limit. */
  chooseMoveLimit: (limit: number | null) => void;
  /** Sends the settings of a quick mode one after another, so the server sees them in this order. */
  applyPreset: (changes: PresetChanges) => void;
  nextMatch: () => void;
  /** Asks the host to confirm, then restarts or goes back to the lobby. */
  confirmHostAction: (action: 'restart' | 'backToLobby') => void;
}
