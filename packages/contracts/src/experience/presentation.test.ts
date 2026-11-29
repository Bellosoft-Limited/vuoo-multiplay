import { describe, expect, it } from 'vitest';

import { joinRefusal, seatLimit, startRefusal } from './presentation.js';

const catalog = (min: number, max: number) => ({
  catalog: {
    title: 'game.catalog.title',
    description: 'game.catalog.description',
    icon: 'assets/icon.svg',
    players: { min, max },
    order: 0,
    visibility: 'listed' as const,
  },
});

describe('seatLimit', () => {
  it('is the room limit capped by players.max', () => {
    expect(seatLimit(catalog(1, 8), 100)).toBe(8);
    expect(seatLimit(catalog(1, 100), 30)).toBe(30);
  });
});

describe('joinRefusal', () => {
  it('lets a person join while a seat is free and refuses a full room (ADR-0008)', () => {
    expect(joinRefusal({ participantCount: 1, seatLimit: 2 })).toBeNull();
    expect(joinRefusal({ participantCount: 2, seatLimit: 2 })).toBe('ROOM_FULL');
  });
});

describe('startRefusal', () => {
  it('needs a Display only when the presentation requires one', () => {
    expect(startRefusal({ display: 'required', displayConnected: true })).toBeNull();
    expect(startRefusal({ display: 'required', displayConnected: false })).toBe(
      'DISPLAY_NOT_CONNECTED',
    );
    for (const display of ['optional', 'none'] as const) {
      expect(startRefusal({ display, displayConnected: false })).toBeNull();
    }
  });
});
