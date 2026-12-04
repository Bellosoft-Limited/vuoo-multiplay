import { describe, expect, it } from 'vitest';

import { champion, nextMatch, recordWin, startSeries } from './series.js';

describe('series', () => {
  it('starts at 0 x 0 with the given team opening', () => {
    expect(startSeries('O')).toEqual({ wins: { X: 0, O: 0 }, played: 0, opener: 'O' });
  });

  it('counts a win without changing the input', () => {
    const series = startSeries('X');
    const next = recordWin(series, 'O');
    expect(next).toMatchObject({ wins: { X: 0, O: 1 }, played: 1 });
    expect(series.wins.O).toBe(0);
  });

  it('is open until a team has two wins', () => {
    let series = startSeries('X');
    series = recordWin(series, 'X');
    series = recordWin(series, 'O');
    expect(champion(series)).toBeNull();
    series = recordWin(series, 'O');
    expect(champion(series)).toBe('O');
  });

  it('ends 2 x 0 without a third match', () => {
    const series = recordWin(recordWin(startSeries('X'), 'X'), 'X');
    expect(champion(series)).toBe('X');
    expect(series.played).toBe(2);
  });

  it('alternates who opens, whatever happened in the match', () => {
    let series = startSeries('X');
    series = nextMatch(recordWin(series, 'X'));
    expect(series.opener).toBe('O');
    series = nextMatch(recordWin(series, 'O'));
    expect(series.opener).toBe('X');
  });
});
