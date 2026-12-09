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
import { applyMove, applyPlace, applyPower, type Match } from './match.js';
import type { Power, PowerUse } from './powers.js';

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
export type BotMove =
  | { kind: 'push'; entry: Entry }
  | { kind: 'place'; cell: number }
  | { kind: 'power'; use: PowerUse };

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

/** How strong a bot plays (GDD decisions 33 and 36): the host picks it for each bot, normal by default. */
export const BOT_LEVELS = ['easy', 'normal', 'hard'] as const;
export type BotLevel = (typeof BOT_LEVELS)[number];
export const DEFAULT_BOT_LEVEL: BotLevel = 'normal';

/** How well the position stands for `team` once the others have replied: open winning moves count most. */
function standing(after: Match, team: Team): number {
  if (after.winner) return after.winner.winner === team ? 1_000 : -1_000;
  if (after.status === 'finished') return 0;
  return (
    100 * (threats(after, team) - threats(after, other(team))) +
    shape(after.board, after.size, team)
  );
}

/**
 * The hard level looks two moves ahead: for each of its moves it takes the reply that is worst for it, and keeps the
 * move whose worst case is best. A move that hands the other team a win is never chosen when a safe one exists, and a
 * move that leaves it a winning move whatever the reply (a fork) beats one that does not.
 */
function chooseHard(match: Match, botId: string, random: () => number): BotMove {
  const team = match.order.find((seat) => seat.id === botId)?.team ?? 'O';
  const candidates = legalMoves(match, botId);
  const winning = candidates.filter(({ after }) => after.winner?.winner === team);
  if (winning.length > 0) return pick(winning, random).move;
  const scored = candidates.map(({ move, after }) => {
    const lost = after.winner?.winner === other(team) ? 1 : 0;
    const next = after.status === 'playing' ? after.order[after.turn] : undefined;
    const replies = next ? legalMoves(after, next.id) : [];
    const values = replies.map((reply) => standing(reply.after, team));
    // The next player minimises the bot's standing when it is the other team, and maximises it when it is the bot's.
    const worst =
      values.length === 0
        ? standing(after, team)
        : next?.team === team
          ? Math.max(...values)
          : Math.min(...values);
    return { move, lost, worst };
  });
  scored.sort((a, b) => a.lost - b.lost || b.worst - a.worst);
  const best = scored[0];
  if (!best) throw new Error('the bot has no legal move');
  const ties = scored.filter(
    (candidate) => candidate.lost === best.lost && candidate.worst === best.worst,
  );
  return pick(ties, random).move;
}

/**
 * The easy level plays any legal move at random, but takes a win when it has one. The normal level wins when it can,
 * avoids handing the win over, blocks the other team's winning moves and then prefers the best shape (ties at random).
 * The hard level looks two moves ahead. All three play both games.
 */
function chooseBaseMove(
  match: Match,
  botId: string,
  random: () => number,
  level: BotLevel,
): BotMove {
  if (level === 'hard') return chooseHard(match, botId, random);
  const team = match.order.find((seat) => seat.id === botId)?.team ?? 'O';
  const rival = other(team);
  const candidates = legalMoves(match, botId);
  const winning = candidates.filter(({ after }) => after.winner?.winner === team);
  if (winning.length > 0) return pick(winning, random).move;
  if (level === 'easy') {
    if (candidates.length === 0) throw new Error('the bot has no legal move');
    return pick(candidates, random).move;
  }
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

/** Every way the bot's team can use `power` now, with the match it leads to. */
function powerUses(match: Match, botId: string, power: Power): { use: PowerUse; after: Match }[] {
  const team = match.order.find((seat) => seat.id === botId)?.team ?? 'O';
  const cells = match.board.map((_, at) => at);
  const entries = entriesFor(match.size);
  const uses: PowerUse[] =
    power === 'remove'
      ? cells.filter((cell) => match.board[cell] === other(team)).map((cell) => ({ power, cell }))
      : power === 'swap'
        ? cells.flatMap((a) =>
            cells.filter((b) => b > a).map((b): PowerUse => ({ power, cells: [a, b] })),
          )
        : entries.flatMap((first) =>
            entries.map((second): PowerUse => ({ power, entries: [first, second] })),
          );
  return uses.flatMap((use) => {
    const result = applyPower(match, botId, use);
    return result.ok ? [{ use, after: result.match }] : [];
  });
}

/**
 * The move of the bot (GDD decisions 33, 36 and 58). In the Powers game the bot uses its team's power only to win on
 * the spot or to stop the other team from winning on its next move (the easy level only to win); otherwise it plays
 * like in the push game.
 */
export function chooseBotMove(
  match: Match,
  botId: string,
  random: () => number,
  level: BotLevel = DEFAULT_BOT_LEVEL,
): BotMove {
  const base = chooseBaseMove(match, botId, random, level);
  const team = match.order.find((seat) => seat.id === botId)?.team ?? 'O';
  const held = match.powers?.[team];
  if (match.game !== 'powers' || !held || held.used) return base;
  const uses = powerUses(match, botId, held.power);
  const planned = base.kind === 'push' ? applyMove(match, botId, base.entry) : null;
  // A normal move that already wins keeps the power for later.
  if (planned?.ok && planned.match.winner?.winner === team) return base;
  const winning = uses.filter(({ after }) => after.winner?.winner === team);
  if (winning.length > 0) return { kind: 'power', use: pick(winning, random).use };
  if (level === 'easy' || !planned) return base;
  const rival = other(team);
  const exposed =
    planned.ok && (planned.match.winner?.winner === rival || threats(planned.match, rival) > 0);
  if (!exposed) return base;
  const safe = uses.filter(
    ({ after }) => after.status === 'playing' && threats(after, rival) === 0,
  );
  return safe.length > 0 ? { kind: 'power', use: pick(safe, random).use } : base;
}
