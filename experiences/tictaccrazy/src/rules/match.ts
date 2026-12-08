// Pure rules of a Tic-Tac-Crazy match (GDD sections 2.1, 2.2 and 2.4): who may start, the turn order and applying a
// move. No timers, randomness or I/O: the server decides who opens and passes it in as `first`.
import {
  push,
  type PushStyle,
  resolveWinner,
  emptyBoard,
  type Board,
  type Entry,
  type Team,
  type WinResult,
} from './board.js';
import { noMarks, placeMark, type GameKind, type Marks } from './ghost.js';

/** The board size of the MVP (GDD 2.1). */
export const BOARD_SIZE = 4;
/** The sizes the host can pick in the lobby (GDD 2.1); 4 x 4 is the default. */
export const BOARD_SIZES = [3, 4, 5] as const;
export type BoardSize = (typeof BOARD_SIZES)[number];
export const MAX_BOARD_SIZE = 5;
/** Time a player has to move before losing the turn (GDD 2.2). */
export const TURN_MS = 20_000;
/** Seconds per move of the fast mode the host can pick (GDD decision 29); 8 is the default. */
export const FAST_TURN_SECONDS = [3, 5, 8] as const;
export type FastTurnSeconds = (typeof FAST_TURN_SECONDS)[number];
export const DEFAULT_FAST_TURN_SECONDS: FastTurnSeconds = 8;
/** Seconds left at or below which a fast countdown turns red, unless the whole move lasts that long or less. */
export const FAST_URGENT_SECONDS = 3;

export function isFastTurnSeconds(value: number): value is FastTurnSeconds {
  return (FAST_TURN_SECONDS as readonly number[]).includes(value);
}

/** How long the result stays on screen before the room goes back to the lobby by itself (GDD, Q10). */
export const RESULT_MS = 30_000;
/** Turns lost in a row, from any team, that end the match (GDD 2.2). */
export const MAX_MISSED_TURNS = 3;

/** Moves per team the host can pick: even numbers, so both teams get the same count in a pair or alone. */
export const MOVE_LIMIT_MIN = 6;
export const MOVE_LIMIT_MAX = 30;
export const MOVE_LIMIT_STEP = 2;
export const DEFAULT_MOVE_LIMIT = 10;
/** The Ghost game allows shorter and much longer limits (GDD decision 41). */
export const GHOST_MOVE_LIMIT_MIN = 2;
export const GHOST_MOVE_LIMIT_MAX = 100;

/** The smallest and largest limit the host can pick for `game`. */
export function moveLimitRange(game: GameKind = 'push'): { min: number; max: number } {
  return game === 'ghost'
    ? { min: GHOST_MOVE_LIMIT_MIN, max: GHOST_MOVE_LIMIT_MAX }
    : { min: MOVE_LIMIT_MIN, max: MOVE_LIMIT_MAX };
}

export function isValidMoveLimit(value: number, game: GameKind = 'push'): boolean {
  const { min, max } = moveLimitRange(game);
  return Number.isInteger(value) && value >= min && value <= max && value % MOVE_LIMIT_STEP === 0;
}

/** The limit brought into the range of `game`, for when the host changes the game with a limit already set. */
export function clampMoveLimit(value: number, game: GameKind): number {
  const { min, max } = moveLimitRange(game);
  return Math.min(max, Math.max(min, value));
}

/** A player sitting on a side. */
export interface Seat {
  id: string;
  team: Team;
}

/** Why a lobby cannot start. */
export type StartRefusal = 'NOT_ENOUGH_PLAYERS' | 'UNBALANCED_SIDES' | 'NO_HUMAN_PLAYER';

/** Whether the sides picked in the lobby can start a match: one against one or two against two (GDD 2.1). */
export function startRefusal(
  sides: readonly Team[],
  /** How many of the seated players are people; bots alone cannot play (GDD decision 33). */
  humans: number = sides.length,
): StartRefusal | null {
  const x = sides.filter((side) => side === 'X').length;
  const o = sides.length - x;
  if (x === 0 || o === 0) return 'NOT_ENOUGH_PLAYERS';
  if (x !== o || x > 2) return 'UNBALANCED_SIDES';
  if (humans === 0) return 'NO_HUMAN_PLAYER';
  return null;
}

/** Turn order: the teams alternate starting with `first`, and each team's players take turns in seat order. */
export function turnOrder(seats: readonly Seat[], first: Team): Seat[] {
  const opening = seats.filter((seat) => seat.team === first);
  const answering = seats.filter((seat) => seat.team !== first);
  const order: Seat[] = [];
  for (let at = 0; at < Math.max(opening.length, answering.length); at += 1) {
    const a = opening[at];
    const b = answering[at];
    if (a) order.push(a);
    if (b) order.push(b);
  }
  return order;
}

/** The state of a match in progress or finished. */
export interface Match {
  size: number;
  board: Board;
  /** Players in the order they move. */
  order: readonly Seat[];
  /** Index in `order` of the player to move. */
  turn: number;
  status: 'playing' | 'finished';
  winner: WinResult | null;
  /** Turns lost in a row, from any team; a move resets it. */
  missed: number;
  /** How marks enter the board in this match. */
  pushStyle: PushStyle;
  /** Moves each team may make, or `null` without a limit. */
  moveLimit: number | null;
  /** Moves each team still has; `null` without a limit. */
  movesLeft: Record<Team, number> | null;
  /** How the match ended: a completed line, or both teams using all their moves. */
  endedBy: 'line' | 'limit' | null;
  /** The match ended by the limit with the same marks on both sides. */
  draw: boolean;
  /** Which game is played: pushing the line or marks that vanish. */
  game: GameKind;
  /** Ghost only: the cells of each team in placement order, the oldest first. */
  marks: Marks;
  /** Push game: the entry each team used last and how many of its own moves in a row used it (GDD decision 49). */
  streak: Record<Team, { entry: Entry; count: number } | null>;
}

/** The most moves in a row a team may make on the same entry. */
export const MAX_SAME_ENTRY = 2;

const sameEntry = (a: Entry, b: Entry) => a.edge === b.edge && a.index === b.index;

/** The entries `team` may not use now: the one it already used `MAX_SAME_ENTRY` moves in a row. */
export function blockedEntries(match: Match, team: Team): Entry[] {
  const last = match.streak[team];
  return last && last.count >= MAX_SAME_ENTRY ? [last.entry] : [];
}

function nextStreak(last: Match['streak'][Team], entry: Entry): { entry: Entry; count: number } {
  return { entry, count: last && sameEntry(last.entry, entry) ? last.count + 1 : 1 };
}

/** A new match on an empty board. Throws if the sides cannot start: the caller checks `startRefusal` first. */
export function startMatch(
  seats: readonly Seat[],
  first: Team,
  size: number = BOARD_SIZE,
  pushStyle: PushStyle = 'classic',
  moveLimit: number | null = null,
  game: GameKind = 'push',
): Match {
  const refusal = startRefusal(seats.map((seat) => seat.team));
  if (refusal) throw new Error(`Cannot start a match: ${refusal}`);
  return {
    size,
    board: emptyBoard(size),
    order: turnOrder(seats, first),
    turn: 0,
    status: 'playing',
    winner: null,
    missed: 0,
    pushStyle,
    moveLimit,
    movesLeft: moveLimit === null ? null : { X: moveLimit, O: moveLimit },
    endedBy: null,
    draw: false,
    game,
    marks: noMarks(),
    streak: { X: null, O: null },
  };
}

/** Index of the next player whose team still has moves, starting after `from`; `from` itself if none. */
function nextTurn(match: Match, from: number, movesLeft: Match['movesLeft']): number {
  const count = match.order.length;
  for (let step = 1; step <= count; step += 1) {
    const at = (from + step) % count;
    const seat = match.order[at];
    if (seat && (!movesLeft || movesLeft[seat.team] > 0)) return at;
  }
  return from;
}

const countMarks = (board: Board, team: Team) => board.filter((cell) => cell === team).length;

/** Why a move was refused. */
export type MoveRefusal =
  | 'NOT_PLAYING'
  | 'NOT_YOUR_TURN'
  /** A push in the Ghost game, or a placement in the push game. */
  | 'WRONG_GAME'
  | 'CELL_TAKEN'
  /** Push game: the team already used this entry twice in a row. */
  | 'REPEATED_ENTRY';

export type MoveResult =
  | { ok: true; match: Match; fallen: Team | null; shifted: boolean; landedAt: number }
  | { ok: false; reason: MoveRefusal };

export type PlaceResult =
  { ok: true; match: Match; vanished: number | null } | { ok: false; reason: MoveRefusal };

/** Counts the move, decides the winner or the draw and passes the turn: shared by pushes and placements. */
function finishMove(match: Match, team: Team, board: Board, marks: Marks): Match {
  const movesLeft = match.movesLeft && {
    ...match.movesLeft,
    [team]: match.movesLeft[team] - 1,
  };
  // With a limit, a move that aligns both teams goes to the team with more moves left; the mover wins a tie.
  const rival: Team = team === 'X' ? 'O' : 'X';
  const preferred = movesLeft && movesLeft[rival] > movesLeft[team] ? rival : team;
  const winner = resolveWinner(board, match.size, preferred);
  const outOfMoves = movesLeft !== null && movesLeft.X === 0 && movesLeft.O === 0;
  let finalWinner = winner;
  let draw = false;
  let endedBy: Match['endedBy'] = winner ? 'line' : null;
  if (!winner && outOfMoves) {
    endedBy = 'limit';
    const x = countMarks(board, 'X');
    const o = countMarks(board, 'O');
    draw = x === o;
    finalWinner = draw ? null : { winner: x > o ? 'X' : 'O', cells: [] };
  }
  const finished = endedBy !== null;
  return {
    ...match,
    board,
    marks,
    movesLeft,
    winner: finalWinner,
    draw,
    endedBy,
    status: finished ? 'finished' : 'playing',
    turn: finished ? match.turn : nextTurn(match, match.turn, movesLeft),
    missed: 0,
  };
}

/**
 * Applies the push of `actorId`: pushes the mark of their team, checks the winner and passes the turn. Returns a new
 * match; the input is never changed. Refuses a move out of turn, after the match ended or in the Ghost game.
 */
export function applyMove(match: Match, actorId: string, entry: Entry): MoveResult {
  if (match.status !== 'playing') return { ok: false, reason: 'NOT_PLAYING' };
  const player = match.order[match.turn];
  if (!player || player.id !== actorId) return { ok: false, reason: 'NOT_YOUR_TURN' };
  if (match.game !== 'push') return { ok: false, reason: 'WRONG_GAME' };
  if (blockedEntries(match, player.team).some((blocked) => sameEntry(blocked, entry))) {
    return { ok: false, reason: 'REPEATED_ENTRY' };
  }
  const { board, fallen, shifted, landedAt } = push(
    match.board,
    match.size,
    player.team,
    entry,
    match.pushStyle,
  );
  return {
    ok: true,
    fallen,
    shifted,
    landedAt,
    match: {
      ...finishMove(match, player.team, board, match.marks),
      streak: { ...match.streak, [player.team]: nextStreak(match.streak[player.team], entry) },
    },
  };
}

/**
 * Applies the placement of `actorId` in the Ghost game: the mark goes into the empty `cell` and, with the team at its
 * limit, its oldest mark vanishes before the winner is checked. Refuses a taken cell or a push game.
 */
export function applyPlace(match: Match, actorId: string, cell: number): PlaceResult {
  if (match.status !== 'playing') return { ok: false, reason: 'NOT_PLAYING' };
  const player = match.order[match.turn];
  if (!player || player.id !== actorId) return { ok: false, reason: 'NOT_YOUR_TURN' };
  if (match.game !== 'ghost') return { ok: false, reason: 'WRONG_GAME' };
  const placed = placeMark(match.board, match.size, player.team, match.marks, cell);
  if (!placed) return { ok: false, reason: 'CELL_TAKEN' };
  return {
    ok: true,
    vanished: placed.vanished,
    match: finishMove(match, player.team, placed.board, placed.marks),
  };
}

/**
 * The player of the turn ran out of time: the turn passes and nothing is inserted. With a move limit the lost turn
 * also uses one of the team's moves, which can end the match by the limit. `abandoned` is true once
 * `MAX_MISSED_TURNS` turns were lost in a row, and the caller then ends the match. A finished match is returned as is.
 */
export function skipTurn(match: Match): { match: Match; abandoned: boolean } {
  if (match.status !== 'playing') return { match, abandoned: false };
  const missed = match.missed + 1;
  const player = match.order[match.turn];
  // The board does not change, so the line rules cannot find a new winner: only the limit can end the match.
  const next =
    match.movesLeft && player
      ? finishMove(match, player.team, match.board, match.marks)
      : { ...match, turn: nextTurn(match, match.turn, match.movesLeft) };
  return {
    match: { ...next, missed },
    abandoned: missed >= MAX_MISSED_TURNS,
  };
}
