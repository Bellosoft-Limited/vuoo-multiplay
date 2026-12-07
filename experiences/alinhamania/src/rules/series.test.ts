import { describe, expect, it } from 'vitest';

import {
  champion,
  nextMatch,
  recordDraw,
  recordWin,
  seriesOver,
  SERIES_MAX_MATCHES,
  startSeries,
} from './series.js';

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

  it('counts a draw as a played match without a point', () => {
    const series = recordDraw(startSeries('X'));
    expect(series).toMatchObject({ wins: { X: 0, O: 0 }, played: 1 });
    expect(champion(series)).toBeNull();
    expect(seriesOver(series)).toBe(false);
  });

  it('is over with a champion or after the most matches', () => {
    let series = startSeries('X');
    expect(seriesOver(series)).toBe(false);
    series = recordWin(recordWin(series, 'O'), 'O');
    expect(seriesOver(series)).toBe(true);

    let draws = startSeries('X');
    for (let at = 0; at < SERIES_MAX_MATCHES - 1; at += 1) draws = recordDraw(draws);
    expect(seriesOver(draws)).toBe(false);
    draws = recordDraw(draws);
    expect(seriesOver(draws)).toBe(true);
    expect(champion(draws)).toBeNull();
  });

  it('can end with one win each and drawn matches in between', () => {
    let series = startSeries('X');
    series = recordWin(series, 'X');
    series = recordDraw(series);
    series = recordWin(series, 'O');
    expect(seriesOver(series)).toBe(false);
    series = recordDraw(recordDraw(series));
    expect(seriesOver(series)).toBe(true);
    expect(series.wins).toEqual({ X: 1, O: 1 });
  });
});
