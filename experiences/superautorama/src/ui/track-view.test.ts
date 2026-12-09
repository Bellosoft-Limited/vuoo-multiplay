import { describe, expect, it } from 'vitest';

import { buildTrack } from '../rules/track.js';
import { TRACK_PRESETS } from '../rules/tracks/index.js';
import type { ViewRect } from './scene.js';
import { fitTrackView, TRACK_VIEW, type ScreenRect } from './track-view.js';

const SCREEN: ScreenRect = { x: 0, y: 0, width: 1920, height: 1080 };
/** 1920 × 1080 shows the 1600 × 900 space at 1.2 CSS px per virtual px. */
const FULL = 1.2;

const scaleOf = (view: ViewRect) => SCREEN.width / view.width;

/** The least room between the asphalt and any card, in CSS px (negative: under a card). */
function clearance(
  track: ReturnType<typeof buildTrack>,
  view: ViewRect,
  cards: readonly ScreenRect[],
): number {
  const scale = scaleOf(view);
  let least = Infinity;
  for (const point of track.samples) {
    const x = (point.x - view.x) * scale;
    const y = (point.y - view.y) * scale;
    for (const card of cards) {
      const dx = Math.max(card.x - x, 0, x - card.x - card.width);
      const dy = Math.max(card.y - y, 0, y - card.y - card.height);
      least = Math.min(least, Math.hypot(dx, dy) - track.halfWidth * scale);
    }
  }
  return least;
}

describe('track view', () => {
  const classic = buildTrack(TRACK_PRESETS.classic, 5);
  /** The standings tower over the top-left curve of Classic, and the QR Code over the bottom-right one. */
  const tower: ScreenRect = { x: 17, y: 17, width: 380, height: 240 };
  const qr: ScreenRect = { x: 1580, y: 915, width: 323, height: 150 };

  it('has no view for a screen with no size', () => {
    expect(fitTrackView(classic, { ...SCREEN, width: 0 }, [])).toBeNull();
  });

  it('shows the track at full size, centred and filling the screen, when no card is in the way', () => {
    const view = fitTrackView(classic, SCREEN, []);
    if (!view) throw new Error('no view');
    expect(scaleOf(view)).toBeCloseTo(FULL);
    expect(view.width / view.height).toBeCloseTo(SCREEN.width / SCREEN.height);
    // A card on free grass changes nothing.
    expect(fitTrackView(classic, SCREEN, [{ x: 0, y: 0, width: 40, height: 40 }])).toEqual(view);
  });

  it('scales and moves the track just enough to keep the asphalt clear of the cards', () => {
    expect(
      clearance(classic, fitTrackView(classic, SCREEN, []) ?? SCREEN, [tower, qr]),
    ).toBeLessThan(0);
    const view = fitTrackView(classic, SCREEN, [tower, qr]);
    if (!view) throw new Error('no view');
    expect(clearance(classic, view, [tower, qr])).toBeGreaterThanOrEqual(
      SCREEN.height * TRACK_VIEW.gap - 1,
    );
    expect(scaleOf(view)).toBeLessThan(FULL);
    expect(scaleOf(view)).toBeGreaterThan(FULL * 0.8);
    // Still the whole track on the screen.
    const scale = scaleOf(view);
    for (const point of classic.samples) {
      expect((point.x - view.x) * scale).toBeGreaterThan(0);
      expect((point.y - view.y) * scale).toBeLessThan(SCREEN.height);
    }
  });

  it('shows the whole space when even the smallest track would be under a card', () => {
    const view = fitTrackView(classic, SCREEN, [{ ...SCREEN }]);
    expect(view && scaleOf(view)).toBeCloseTo(FULL);
  });
});
