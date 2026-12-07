import { describe, expect, it } from 'vitest';

import { type Board, type Cell, type Team } from './board.js';
import { BOT_NAMES, chooseBotMove, pickBotName } from './bot.js';
import { applyMove, startMatch, type Match } from './match.js';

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

describe('the bot move (normal level)', () => {
  it('wins when a push completes its line', () => {
    const board = rows('O O O .', '. . . .', 'X X . .', '. . . .');
    const match = botTurn(board);
    const entry = chooseBotMove(match, 'bot', low);
    const result = applyMove(match, 'bot', entry);
    expect(result.ok && result.match.winner?.winner).toBe('O');
  });

  it('blocks the entry that would win for the other team', () => {
    // X threatens to line up row 0 by pushing from the left; O cannot win now and must change that row.
    const board = rows('X X X .', '. . . .', '. . . .', '. . . .');
    const match = botTurn(board);
    const entry = chooseBotMove(match, 'bot', low);
    const result = applyMove(match, 'bot', entry);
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
      const entry = chooseBotMove(match, 'bot', () => draw / 10);
      const result = applyMove(match, 'bot', entry);
      expect(result.ok && result.match.winner?.winner).not.toBe('X');
    }
  });

  it('always returns a legal entry, also on a full board', () => {
    const board = rows('X O X O', 'O X O X', 'X O X O', 'O X O X');
    const match = botTurn(board);
    const entry = chooseBotMove(match, 'bot', low);
    expect(applyMove(match, 'bot', entry).ok).toBe(true);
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
