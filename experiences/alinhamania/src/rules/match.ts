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
/** How long the result stays on screen before the room goes back to the lobby by itself (GDD, Q10). */
export const RESULT_MS = 30_000;
/** Turns lost in a row, from any team, that end the match (GDD 2.2). */
export const MAX_MISSED_TURNS = 3;

/** A player sitting on a side. */
export interface Seat {
  id: string;
  team: Team;
}

/** Why a lobby cannot start. */
export type StartRefusal = 'NOT_ENOUGH_PLAYERS' | 'UNBALANCED_SIDES';

/** Whether the sides picked in the lobby can start a match: one against one or two against two (GDD 2.1). */
export function startRefusal(sides: readonly Team[]): StartRefusal | null {
  const x = sides.filter((side) => side === 'X').length;
  const o = sides.length - x;
  if (x === 0 || o === 0) return 'NOT_ENOUGH_PLAYERS';
  if (x !== o || x > 2) return 'UNBALANCED_SIDES';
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
}

/** A new match on an empty board. Throws if the sides cannot start: the caller checks `startRefusal` first. */
export function startMatch(
  seats: readonly Seat[],
  first: Team,
  size: number = BOARD_SIZE,
  pushStyle: PushStyle = 'classic',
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
  };
}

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
  const winner = resolveWinner(board, match.size, player.team);
  return {
    ok: true,
    fallen,
    shifted,
    landedAt,
    match: {
      ...match,
      board,
      winner,
      status: winner ? 'finished' : 'playing',
      turn: winner ? match.turn : (match.turn + 1) % match.order.length,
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
    match: { ...match, missed, turn: (match.turn + 1) % match.order.length },
    abandoned: missed >= MAX_MISSED_TURNS,
  };
}
