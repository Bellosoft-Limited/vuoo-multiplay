import { describe, expect, it } from 'vitest';

import {
  createLeaderboard,
  forgetParticipant,
  rankedEntries,
  recordMatch,
  type FinishedMatch,
} from './leaderboard.js';

let nextMatchId = 1;
function played(
  left: string,
  right: string,
  outcome: Partial<Omit<FinishedMatch, 'left' | 'right' | 'matchId'>> = {},
): FinishedMatch {
  const matchId = nextMatchId;
  nextMatchId += 1;
  return {
    matchId,
    left: { participantId: left, nickname: left.toUpperCase() },
    right: { participantId: right, nickname: right.toUpperCase() },
    score: 0,
    targetsTotal: 8,
    completed: false,
    remainingTicks: null,
    lastScoreTicks: null,
    ...outcome,
  };
}

const completed = (remainingTicks: number) => ({
  score: 8,
  completed: true,
  remainingTicks,
  lastScoreTicks: 5400 - remainingTicks,
});

describe('leaderboard', () => {
  it('lists every finished match, a pair that plays again included', () => {
    const board = createLeaderboard();
    recordMatch(board, played('ana', 'bruno', { score: 3, lastScoreTicks: 100 }));
    recordMatch(board, played('ana', 'bruno', { score: 5, lastScoreTicks: 100 }));
    expect(board.entries).toHaveLength(2);
  });

  it('numbers pairs in the order they first appear, whatever their sides', () => {
    const board = createLeaderboard();
    expect(recordMatch(board, played('ana', 'bruno')).pair).toBe(1);
    expect(recordMatch(board, played('caio', 'duda')).pair).toBe(2);
    expect(recordMatch(board, played('bruno', 'ana')).pair).toBe(1);
    expect(recordMatch(board, played('ana', 'caio')).pair).toBe(3);
  });

  it('ranks completed matches first by remaining time, then points, then the earlier last point', () => {
    const board = createLeaderboard();
    const slowFinish = recordMatch(board, played('a', 'b', completed(600)));
    const many = recordMatch(board, played('c', 'd', { score: 7, lastScoreTicks: 4000 }));
    const fastFinish = recordMatch(board, played('e', 'f', completed(1200)));
    const lateFew = recordMatch(board, played('g', 'h', { score: 3, lastScoreTicks: 3000 }));
    const earlyFew = recordMatch(board, played('i', 'j', { score: 3, lastScoreTicks: 1000 }));
    const none = recordMatch(board, played('k', 'l'));
    const noneLater = recordMatch(board, played('m', 'n'));
    expect(rankedEntries(board)).toEqual([
      fastFinish,
      slowFinish,
      many,
      earlyFew,
      lateFew,
      none,
      noneLater,
    ]);
  });

  it('forgets who played when a player leaves, keeping the numbers and the pair number', () => {
    const board = createLeaderboard();
    recordMatch(board, played('ana', 'bruno', { score: 4, lastScoreTicks: 10 }));
    recordMatch(board, played('ana', 'bruno', { score: 2, lastScoreTicks: 10 }));
    const other = recordMatch(board, played('caio', 'duda', { score: 1, lastScoreTicks: 10 }));
    forgetParticipant(board, 'bruno');
    expect(board.entries.slice(0, 2)).toMatchObject([
      {
        pair: 1,
        score: 4,
        left: { participantId: null, nickname: '' },
        right: { participantId: null },
      },
      {
        pair: 1,
        score: 2,
        left: { participantId: null },
        right: { participantId: null, nickname: '' },
      },
    ]);
    expect(other.left.nickname).toBe('CAIO');
    // Ana with a new partner is a new pair.
    expect(recordMatch(board, played('ana', 'eva')).pair).toBe(3);
  });
});
