import { describe, expect, it } from 'vitest';

import { entriesFor, type Board, type Cell, type Team } from './board.js';
import {
  BOT_LEVELS,
  BOT_NAMES,
  DEFAULT_BOT_LEVEL,
  chooseBotMove,
  pickBotName,
  type BotMove,
} from './bot.js';
import { applyMove, applyPlace, applyPower, startMatch, type Match } from './match.js';
import type { Power } from './powers.js';

const rows = (...lines: string[]): Board =>
  lines
    .flatMap((line) => line.trim().split(/\s+/))
    .map((cell): Cell => (cell === '.' ? null : (cell as Cell)));

const ANA = { id: 'ana', team: 'X' as Team };
const BOT = { id: 'bot', team: 'O' as Team };

/** The bot (O) to move on `board`. */
const botTurn = (board: Board, limit: number | null = null): Match => ({
  ...startMatch([ANA, BOT], 'O', 4, 'classic', limit),
  board,
});
const low = () => 0;
const playBot = (match: Match, move: BotMove) =>
  move.kind === 'push'
    ? applyMove(match, 'bot', move.entry)
    : move.kind === 'place'
      ? applyPlace(match, 'bot', move.cell)
      : applyPower(match, 'bot', move.use);

describe('the bot move (normal level)', () => {
  it('wins when a push completes its line', () => {
    const board = rows('O O O .', '. . . .', 'X X . .', '. . . .');
    const match = botTurn(board);
    const move = chooseBotMove(match, 'bot', low);
    const result = playBot(match, move);
    expect(result.ok && result.match.winner?.winner).toBe('O');
  });

  it('blocks the entry that would win for the other team', () => {
    // X threatens to line up row 0 by pushing from the left; O cannot win now and must change that row.
    const board = rows('X X X .', '. . . .', '. . . .', '. . . .');
    const match = botTurn(board);
    const move = chooseBotMove(match, 'bot', low);
    const result = playBot(match, move);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const after = startMatch([ANA, BOT], 'X', 4);
    const threat = (board2: Board) =>
      (['left', 'right', 'top', 'bottom'] as const).some((edge) =>
        [0, 1, 2, 3].some((index) => {
          const reply = applyMove({ ...after, board: board2 }, 'ana', { edge, index });
          return reply.ok && reply.match.winner?.winner === 'X';
        }),
      );
    expect(threat(result.match.board)).toBe(false);
  });

  it('never hands the win to the other team when a safe move exists', () => {
    const board = rows('X X X O', 'O . . .', '. . . .', '. . . .');
    const match = botTurn(board);
    for (let draw = 0; draw < 10; draw += 1) {
      const move = chooseBotMove(match, 'bot', () => draw / 10);
      const result = playBot(match, move);
      expect(result.ok && result.match.winner?.winner).not.toBe('X');
    }
  });

  it('always returns a legal entry, also on a full board', () => {
    const board = rows('X O X O', 'O X O X', 'X O X O', 'O X O X');
    const match = botTurn(board);
    const move = chooseBotMove(match, 'bot', low);
    expect(playBot(match, move).ok).toBe(true);
  });

  it('is deterministic for a given draw', () => {
    const match = botTurn(rows('X . . .', '. O . .', '. . . .', '. . . .'));
    expect(chooseBotMove(match, 'bot', () => 0.3)).toEqual(chooseBotMove(match, 'bot', () => 0.3));
  });
});

describe('bot names', () => {
  it('has about thirty short names per language, none repeated', () => {
    for (const names of Object.values(BOT_NAMES)) {
      expect(names.length).toBeGreaterThanOrEqual(28);
      expect(new Set(names).size).toBe(names.length);
      expect(names.every((name) => name.length <= 12)).toBe(true);
    }
  });

  it('draws a name not taken in the room', () => {
    const taken = new Set(BOT_NAMES['en-GB'].slice(0, -1));
    expect(pickBotName('en-GB', taken, low)).toBe(BOT_NAMES['en-GB'].at(-1));
    expect(BOT_NAMES['pt-BR']).toContain(pickBotName('pt-BR', new Set(), () => 0.5));
  });

  it('falls back to a numbered name when every name is taken', () => {
    const taken = new Set(BOT_NAMES['pt-BR']);
    expect(pickBotName('pt-BR', taken, low)).toBe('Robô 1');
    expect(pickBotName('en-GB', new Set(BOT_NAMES['en-GB']), low)).toBe('Bot 1');
  });
});

describe('the bot move in the Ghost game', () => {
  /** A ghost match on 3 x 3 with the bot (O) to move, `marks` listing each team's cells oldest first. */
  const ghostTurn = (board: Board, marks: { X: number[]; O: number[] }): Match => ({
    ...startMatch([ANA, BOT], 'O', 3, 'classic', null, 'ghost'),
    board,
    marks,
  });

  it('wins by placing the mark that completes its line', () => {
    const match = ghostTurn(rows('O O .', 'X X .', '. . .'), { X: [3, 4], O: [0, 1] });
    const move = chooseBotMove(match, 'bot', low);
    expect(move).toEqual({ kind: 'place', cell: 2 });
  });

  it('blocks the cell that would win for the other team', () => {
    const match = ghostTurn(rows('X X .', '. O .', '. . .'), { X: [0, 1], O: [4] });
    expect(chooseBotMove(match, 'bot', low)).toEqual({ kind: 'place', cell: 2 });
  });

  it('only chooses empty cells, also when its own oldest mark is about to vanish', () => {
    const board = rows('O X O', 'X . .', 'X . O');
    const match = ghostTurn(board, { X: [1, 3, 6], O: [0, 2, 8] });
    for (let draw = 0; draw < 10; draw += 1) {
      const move = chooseBotMove(match, 'bot', () => draw / 10);
      expect(move.kind).toBe('place');
      expect(playBot(match, move).ok).toBe(true);
    }
  });
});

describe('bot levels', () => {
  const ghostTurn = (board: Board, marks: { X: number[]; O: number[] }): Match => ({
    ...startMatch([ANA, BOT], 'O', 3, 'classic', null, 'ghost'),
    board,
    marks,
  });

  it('offers easy, normal and hard, normal by default', () => {
    expect(BOT_LEVELS).toEqual(['easy', 'normal', 'hard']);
    expect(DEFAULT_BOT_LEVEL).toBe('normal');
  });

  it('every level takes a win when it has one', () => {
    const match = ghostTurn(rows('O O .', 'X X .', '. . .'), { X: [3, 4], O: [0, 1] });
    for (const level of BOT_LEVELS) {
      expect(chooseBotMove(match, 'bot', () => 0.7, level)).toEqual({ kind: 'place', cell: 2 });
    }
  });

  it('easy plays at random: different draws give different moves, all legal', () => {
    const match = ghostTurn(rows('X X .', '. O .', '. . .'), { X: [0, 1], O: [4] });
    const moves = Array.from({ length: 10 }, (_, draw) =>
      chooseBotMove(match, 'bot', () => draw / 10, 'easy'),
    );
    const cells = new Set(moves.map((move) => (move.kind === 'place' ? move.cell : -1)));
    expect(cells.size).toBeGreaterThan(3);
    for (const move of moves) expect(playBot(match, move).ok).toBe(true);
  });

  it('easy does not look for blocks: it can leave the other team a win', () => {
    const match = ghostTurn(rows('X X .', '. O .', '. . .'), { X: [0, 1], O: [4] });
    const blocks = Array.from({ length: 10 }, (_, draw) =>
      chooseBotMove(match, 'bot', () => draw / 10, 'easy'),
    ).filter((move) => move.kind === 'place' && move.cell === 2);
    expect(blocks.length).toBeLessThan(10);
  });

  it('hard blocks the other team like normal', () => {
    const match = ghostTurn(rows('X X .', '. O .', '. . .'), { X: [0, 1], O: [4] });
    expect(chooseBotMove(match, 'bot', low, 'hard')).toEqual({ kind: 'place', cell: 2 });
  });

  it('hard makes a fork: a move that leaves two winning cells the other team cannot both block', () => {
    // O holds 0 and 5. Cell 2 threatens 1 and 8; cell 8 threatens 2 and 4. Both are forks; others are not.
    const match = ghostTurn(rows('O . .', 'X . O', '. X .'), { X: [3, 7], O: [0, 5] });
    for (let draw = 0; draw < 10; draw += 1) {
      const move = chooseBotMove(match, 'bot', () => draw / 10, 'hard');
      expect(move.kind).toBe('place');
      expect([2, 8]).toContain(move.kind === 'place' ? move.cell : -1);
    }
  });

  it('hard also plays the push game, always with a legal entry', () => {
    const match = botTurn(rows('X . . .', '. O . .', '. . X .', '. . . .'));
    const move = chooseBotMove(match, 'bot', low, 'hard');
    expect(move.kind).toBe('push');
    expect(playBot(match, move).ok).toBe(true);
  });

  it('hard never hands the win to the other team when a safe move exists', () => {
    const match = botTurn(rows('X X X O', 'O . . .', '. . . .', '. . . .'));
    for (let draw = 0; draw < 5; draw += 1) {
      const move = chooseBotMove(match, 'bot', () => draw / 5, 'hard');
      const result = playBot(match, move);
      expect(result.ok && result.match.winner?.winner).not.toBe('X');
    }
  });
});

describe('bot and the repeated entry rule', () => {
  it('never pushes the entry its team already used twice in a row', () => {
    const base = botTurn(rows('. . . .', '. . . .', '. . . .', '. . . .'));
    const entry = { edge: 'left' as const, index: 0 };
    const match: Match = { ...base, streak: { ...base.streak, O: { entry, count: 2 } } };
    for (const level of BOT_LEVELS) {
      for (let draw = 0; draw < 20; draw += 1) {
        const move = chooseBotMove(match, 'bot', () => draw / 20, level);
        expect(move).not.toEqual({ kind: 'push', entry });
      }
    }
  });
});

describe('bot and powers', () => {
  /** The bot (O) to move in a Powers game with its team holding `own` and Ana's team `rivalPower`. */
  const powersTurn = (board: Board, own: Power, rivalPower: Power = 'double'): Match => ({
    ...startMatch([ANA, BOT], 'O', 4, 'classic', null, 'powers', { X: rivalPower, O: own }),
    board,
  });

  it('uses its power to win on the spot, at every level', () => {
    // Swapping the X of cell 2 with the O of cell 4 completes row 0 for O. The only winning push (O from the top
    // of column 2, replacing that X) is blocked: the team already used it twice in a row.
    const base = powersTurn(rows('O O X O', 'O . . .', '. . . .', '. . X .'), 'swap');
    const match: Match = {
      ...base,
      streak: { ...base.streak, O: { entry: { edge: 'top', index: 2 }, count: 2 } },
    };
    for (const level of BOT_LEVELS) {
      const move = chooseBotMove(match, 'bot', () => 0, level);
      expect(move.kind).toBe('power');
      const result = move.kind === 'power' ? applyPower(match, 'bot', move.use) : null;
      expect(result?.ok && result.match.winner?.winner).toBe('O');
    }
  });

  it('keeps the power when a normal move wins', () => {
    // O pushes from the left into row 0 and completes it; the power stays unused.
    const match = powersTurn(rows('. O O O', '. . . .', 'X . . .', '. . . X'), 'remove');
    expect(chooseBotMove(match, 'bot', () => 0, 'normal').kind).toBe('push');
  });

  it('does not spend the power without a need, and plays like the push game', () => {
    const match = powersTurn(rows('. . . .', '. . . .', '. . . .', '. . . .'), 'double');
    for (const level of BOT_LEVELS) {
      expect(chooseBotMove(match, 'bot', () => 0, level).kind).toBe('push');
    }
  });

  it('never plays a power out of its power, once used, or in another game', () => {
    const used: Match = {
      ...powersTurn(rows('O O X O', 'O . . .', '. . . .', '. . X .'), 'swap'),
    };
    const spent: Match = {
      ...used,
      powers: used.powers && { ...used.powers, O: { power: 'swap', used: true } },
    };
    expect(chooseBotMove(spent, 'bot', () => 0, 'hard').kind).toBe('push');
    const plain = botTurn(rows('O O X O', 'O . . .', '. . . .', '. . X .'));
    expect(chooseBotMove(plain, 'bot', () => 0, 'hard').kind).toBe('push');
  });

  it('uses a power to stop an immediate loss only when it leaves the other team no winning move', () => {
    // Search many positions: whenever the bot spends its power without winning, no push of Ana's team wins next.
    let seed = 7;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    let prevented = 0;
    for (let round = 0; round < 300; round += 1) {
      const board: Board = Array.from({ length: 16 }, () => {
        const draw = next();
        return draw < 0.3 ? 'X' : draw < 0.55 ? 'O' : null;
      });
      const match = powersTurn(board, (['remove', 'swap', 'double'] as const)[round % 3] as Power);
      if (resolveNow(match)) continue;
      const move = chooseBotMove(match, 'bot', next, 'normal');
      if (move.kind !== 'power') continue;
      const result = applyPower(match, 'bot', move.use);
      if (!result.ok) throw new Error(`illegal power ${result.reason}`);
      if (result.match.winner?.winner === 'O') continue;
      prevented += 1;
      expect(result.match.status).toBe('playing');
      const wins = entriesFor(4).some((entry) => {
        const reply = applyMove(result.match, 'ana', entry);
        return reply.ok && reply.match.winner?.winner === 'X';
      });
      expect(wins).toBe(false);
    }
    expect(prevented).toBeGreaterThan(0);
  });
});

/** Whether the position already has a winner on the board (random boards can have lines). */
function resolveNow(match: Match): boolean {
  return entriesFor(match.size).some((entry) => {
    const result = applyMove(match, 'bot', entry);
    return result.ok && result.match.status === 'finished';
  });
}
