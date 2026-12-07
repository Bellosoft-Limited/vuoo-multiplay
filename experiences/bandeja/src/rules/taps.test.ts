import { describe, expect, it } from 'vitest';

import { acceptTap, rankingOf } from './taps.js';

describe('acceptTap', () => {
  it('accepts taps up to the limit inside one second', () => {
    let recent: number[] = [];
    for (let at = 0; at < 3; at += 1) {
      const next = acceptTap(recent, at * 10, 3);
      expect(next).not.toBeNull();
      recent = next ?? [];
    }
    expect(acceptTap(recent, 30, 3)).toBeNull();
  });

  it('forgets taps older than one second', () => {
    expect(acceptTap([0, 10, 20], 1010, 3)).toEqual([20, 1010]);
  });
});

describe('rankingOf', () => {
  it('orders by taps, then nickname, and keeps the top rows', () => {
    const rows = [
      { nickname: 'Bia', taps: 2, online: true },
      { nickname: 'Ana', taps: 2, online: true },
      { nickname: 'Caio', taps: 5, online: false },
    ];
    expect(rankingOf(rows, 2).map((row) => row.nickname)).toEqual(['Caio', 'Ana']);
  });
});
