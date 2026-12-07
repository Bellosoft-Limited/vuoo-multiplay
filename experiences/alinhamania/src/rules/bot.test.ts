import { describe, expect, it } from 'vitest';

import { type Board, type Cell, type Team } from './board.js';
import { BOT_NAMES, chooseBotMove, pickBotName, type BotMove } from './bot.js';
import { applyMove, applyPlace, startMatch, type Match } from './match.js';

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
  move.kind === 'push' ? applyMove(match, 'bot', move.entry) : applyPlace(match, 'bot', move.cell);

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
