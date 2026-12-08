// The bot of the lobby (GDD decision 33, normal level) and its names (decision 36). Pure: the server passes the
// match, the bot's id and a random source, and plays the entry it gets back.
import {
  entriesFor,
  findLines,
  push,
  resolveWinner,
  winLengthFor,
  type Board,
  type Entry,
  type Team,
} from './board.js';
import { emptyCells, placeMark, type Marks } from './ghost.js';
import { applyMove, applyPlace, type Match } from './match.js';

type Locale = 'pt-BR' | 'en-GB';

/** Short names inspired by well-known music, TV, film and video game figures; the user approves the list. */
export const BOT_NAMES: Record<Locale, readonly string[]> = {
  'pt-BR': [
    'Mario',
    'Luigi',
    'Sonic',
    'Link',
    'Zelda',
    'Kratos',
    'Lara',
    'Pikachu',
    'Chaves',
    'Chiquinha',
    'Kiko',
    'Bino',
    'Jaspion',
    'Shrek',
    'Burro',
    'Woody',
    'Buzz',
    'Nemo',
    'Dory',
    'Simba',
    'Elsa',
    'Anitta',
    'Ivete',
    'Gil',
    'Caetano',
    'Elis',
    'Cazuza',
    'Renato',
    'Rita',
    'Raul',
  ],
  'en-GB': [
    'Mario',
    'Luigi',
    'Sonic',
    'Link',
    'Zelda',
    'Kratos',
    'Lara',
    'Pikachu',
    'Shrek',
    'Woody',
    'Buzz',
    'Simba',
    'Elsa',
    'Yoda',
    'Leia',
    'Neo',
    'Trinity',
    'Gandalf',
    'Frodo',
    'Bowie',
    'Freddie',
    'Elton',
    'Adele',
    'Amy',
    'Ozzy',
    'Mick',
    'Sherlock',
    'Wallace',
    'Gromit',
    'Paddington',
  ],
};

/** A name nobody in the room has, drawn at random; "Robô 1" or "Bot 1" if the whole list is taken. */
export function pickBotName(
  locale: Locale,
  taken: ReadonlySet<string>,
  random: () => number,
): string {
  const free = BOT_NAMES[locale].filter((name) => !taken.has(name));
  const name = free[Math.floor(random() * free.length)];
  if (name) return name;
  return locale === 'pt-BR' ? 'Robô 1' : 'Bot 1';
}

const other = (team: Team): Team => (team === 'X' ? 'O' : 'X');

/** What the bot plays: an entry of the edge (push game) or an empty cell (Ghost game). */
export type BotMove = { kind: 'push'; entry: Entry } | { kind: 'place'; cell: number };

/** How many moves win at once for `team` after the bot moved (the real winner rule: the mover wins a tie). */
function threats(after: Match, team: Team): number {
  const { board, size, marks, pushStyle, game } = after;
  if (game === 'ghost') return placementThreats(board, size, team, marks);
  return entriesFor(size).filter((entry) => {
    const pushed = push(board, size, team, entry, pushStyle).board;
    return resolveWinner(pushed, size, team)?.winner === team;
  }).length;
}

function placementThreats(board: Board, size: number, team: Team, marks: Marks): number {
  return emptyCells(board).filter((cell) => {
    const placed = placeMark(board, size, team, marks, cell);
    return placed !== null && resolveWinner(placed.board, size, team)?.winner === team;
  }).length;
}

/** How well `team` stands: longer runs of its own marks count more, runs of the other team count against it. */
function shape(board: Board, size: number, team: Team): number {
  let score = 0;
  for (let length = 2; length < winLengthFor(size); length += 1) {
    for (const line of findLines(board, size, length)) {
      score += (line.team === team ? 1 : -1) * line.cells.length ** 2;
    }
  }
  const mine = board.filter((cell) => cell === team).length;
  return score + mine - board.filter((cell) => cell === other(team)).length;
}

/** Every legal move of the bot with the match it leads to. */
function legalMoves(match: Match, botId: string): { move: BotMove; after: Match }[] {
  if (match.game === 'ghost') {
    return emptyCells(match.board).flatMap((cell) => {
      const result = applyPlace(match, botId, cell);
      return result.ok ? [{ move: { kind: 'place' as const, cell }, after: result.match }] : [];
    });
  }
  return entriesFor(match.size).flatMap((entry) => {
    const result = applyMove(match, botId, entry);
    return result.ok ? [{ move: { kind: 'push' as const, entry }, after: result.match }] : [];
  });
}

/**
 * The normal level: wins when it can; otherwise avoids handing the win over, blocks the other team's winning moves,
 * and then prefers the move that leaves the best shape. Ties go to a random pick. Plays either game.
 */
export function chooseBotMove(match: Match, botId: string, random: () => number): BotMove {
  const team = match.order.find((seat) => seat.id === botId)?.team ?? 'O';
  const rival = other(team);
  const candidates = legalMoves(match, botId);
  const winning = candidates.filter(({ after }) => after.winner?.winner === team);
  if (winning.length > 0) return pick(winning, random).move;
  const scored = candidates.map(({ move, after }) => ({
    move,
    lost: after.winner?.winner === rival ? 1 : 0,
    open: threats(after, rival),
    shape: shape(after.board, match.size, team),
  }));
  scored.sort((a, b) => a.lost - b.lost || a.open - b.open || b.shape - a.shape);
  const best = scored[0];
  if (!best) throw new Error('the bot has no legal move');
  const ties = scored.filter(
    (candidate) =>
      candidate.lost === best.lost &&
      candidate.open === best.open &&
      candidate.shape === best.shape,
  );
  return pick(ties, random).move;
}

function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length)] as T;
}
