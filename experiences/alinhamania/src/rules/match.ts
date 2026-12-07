// Pure rules of a Alinha Mania match (GDD sections 2.1, 2.2 and 2.4): who may start, the turn order and applying a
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

export function isValidMoveLimit(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= MOVE_LIMIT_MIN &&
    value <= MOVE_LIMIT_MAX &&
    value % MOVE_LIMIT_STEP === 0
  );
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
}

/** A new match on an empty board. Throws if the sides cannot start: the caller checks `startRefusal` first. */
export function startMatch(
  seats: readonly Seat[],
  first: Team,
  size: number = BOARD_SIZE,
  pushStyle: PushStyle = 'classic',
  moveLimit: number | null = null,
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
export type MoveRefusal = 'NOT_PLAYING' | 'NOT_YOUR_TURN';

export type MoveResult =
  | { ok: true; match: Match; fallen: Team | null; shifted: boolean; landedAt: number }
  | { ok: false; reason: MoveRefusal };

/**
 * Applies the move of `actorId`: pushes the mark of their team, checks the winner and passes the turn. Returns a new
 * match; the input is never changed. Refuses a move out of turn or after the match ended.
 */
export function applyMove(match: Match, actorId: string, entry: Entry): MoveResult {
  if (match.status !== 'playing') return { ok: false, reason: 'NOT_PLAYING' };
  const player = match.order[match.turn];
  if (!player || player.id !== actorId) return { ok: false, reason: 'NOT_YOUR_TURN' };
  const { board, fallen, shifted, landedAt } = push(
    match.board,
    match.size,
    player.team,
    entry,
    match.pushStyle,
  );
  const movesLeft = match.movesLeft && {
    ...match.movesLeft,
    [player.team]: match.movesLeft[player.team] - 1,
  };
  // With a limit, a push that aligns both teams goes to the team with more moves left; the pusher wins a tie.
  const rival: Team = player.team === 'X' ? 'O' : 'X';
  const preferred = movesLeft && movesLeft[rival] > movesLeft[player.team] ? rival : player.team;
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
    ok: true,
    fallen,
    shifted,
    landedAt,
    match: {
      ...match,
      board,
      movesLeft,
      winner: finalWinner,
      draw,
      endedBy,
      status: finished ? 'finished' : 'playing',
      turn: finished ? match.turn : nextTurn(match, match.turn, movesLeft),
      missed: 0,
    },
  };
}

/**
 * The player of the turn ran out of time: the turn passes and nothing is inserted. `abandoned` is true once
 * `MAX_MISSED_TURNS` turns were lost in a row, and the caller then ends the match. A finished match is returned as is.
 */
export function skipTurn(match: Match): { match: Match; abandoned: boolean } {
  if (match.status !== 'playing') return { match, abandoned: false };
  const missed = match.missed + 1;
  return {
    match: { ...match, missed, turn: nextTurn(match, match.turn, match.movesLeft) },
    abandoned: missed >= MAX_MISSED_TURNS,
  };
}
