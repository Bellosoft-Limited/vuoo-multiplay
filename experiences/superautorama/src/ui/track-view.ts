// Where the Display shows the track (GDD §7): the HUD cards that stay up during a race sit over the screen, so the
// track is scaled and moved just enough that no asphalt is under a card. Pure: it works on the screen size and the
// cards' rectangles, measured by the Display, so it can be tested without a layout.
import { TRACK_SPACE } from '../contracts.js';
import type { TrackGeometry } from '../rules/track.js';
import type { ViewRect } from './scene.js';

/** A rectangle on the screen, in CSS pixels from its top-left corner. */
export interface ScreenRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export const TRACK_VIEW = {
  /** Grass between the asphalt and a card or the screen's edge, as a share of the screen height. */
  gap: 0.008,
  /** Smallest scale tried, as a share of the scale that fits the whole space; below it the cards win. */
  minScale: 0.5,
  /** Step between the scales tried. */
  scaleStep: 0.01,
  /** Positions tried on each axis for each scale (the most central free one wins). */
  positions: 17,
  /** Centre-line points checked, at most this far apart in virtual pixels. */
  checkStep: 12,
} as const;

interface Point {
  readonly x: number;
  readonly y: number;
}

function checkPoints(track: Pick<TrackGeometry, 'samples'>): Point[] {
  const every = Math.max(1, Math.round(TRACK_VIEW.checkStep / sampleSpacing(track)));
  return track.samples.filter((_, index) => index % every === 0);
}

function sampleSpacing({ samples }: Pick<TrackGeometry, 'samples'>): number {
  const [a, b] = samples;
  return a && b ? Math.max(Math.hypot(b.x - a.x, b.y - a.y), 1e-3) : 1;
}

/** Whether a disc of `radius` around any point, placed at `scale` and offset, touches a card. */
function touches(
  points: readonly Point[],
  radius: number,
  scale: number,
  offsetX: number,
  offsetY: number,
  cards: readonly ScreenRect[],
): boolean {
  const reach = radius * radius;
  for (const point of points) {
    const x = offsetX + point.x * scale;
    const y = offsetY + point.y * scale;
    for (const card of cards) {
      const dx = Math.max(card.x - x, 0, x - card.x - card.width);
      const dy = Math.max(card.y - y, 0, y - card.y - card.height);
      if (dx * dx + dy * dy < reach) return true;
    }
  }
  return false;
}

/** The view that shows the virtual space at `scale` with its origin at (`offsetX`, `offsetY`) on the screen. */
const viewAt = (screen: ScreenRect, scale: number, offsetX: number, offsetY: number): ViewRect => ({
  x: -offsetX / scale,
  y: -offsetY / scale,
  width: screen.width / scale,
  height: screen.height / scale,
});

/**
 * The view of the track for a screen of `screen.width` × `screen.height` with `cards` over it: the largest scale, up
 * to the one that fits the whole space, at which the asphalt can sit clear of every card and inside the screen,
 * placed as close to the centre as it can. The view always fills the screen, so past the space there is grass.
 * `null` for a screen with no size.
 */
export function fitTrackView(
  track: Pick<TrackGeometry, 'samples' | 'halfWidth'>,
  screen: ScreenRect,
  cards: readonly ScreenRect[],
): ViewRect | null {
  const { width, height } = screen;
  if (!(width > 0) || !(height > 0) || track.samples.length === 0) return null;
  const gap = height * TRACK_VIEW.gap;
  const full = Math.min(width / TRACK_SPACE.width, height / TRACK_SPACE.height);
  const points = checkPoints(track);
  const { halfWidth } = track;
  const minX = Math.min(...track.samples.map((p) => p.x)) - halfWidth;
  const maxX = Math.max(...track.samples.map((p) => p.x)) + halfWidth;
  const minY = Math.min(...track.samples.map((p) => p.y)) - halfWidth;
  const maxY = Math.max(...track.samples.map((p) => p.y)) + halfWidth;
  const solid = cards.filter((card) => card.width > 0 && card.height > 0);
  const steps = Math.round((1 - TRACK_VIEW.minScale) / TRACK_VIEW.scaleStep);
  const last = TRACK_VIEW.positions - 1;

  for (let step = 0; step <= steps; step++) {
    const scale = full * (1 - step * TRACK_VIEW.scaleStep);
    // The offsets that keep the asphalt inside the screen; a track wider than the room left is centred.
    let lowX = gap - minX * scale;
    let highX = width - gap - maxX * scale;
    let lowY = gap - minY * scale;
    let highY = height - gap - maxY * scale;
    if (highX < lowX) lowX = highX = (lowX + highX) / 2;
    if (highY < lowY) lowY = highY = (lowY + highY) / 2;
    const centreX = (lowX + highX) / 2;
    const centreY = (lowY + highY) / 2;
    const tries: { x: number; y: number; distance: number }[] = [];
    for (let i = 0; i <= last; i++) {
      for (let j = 0; j <= last; j++) {
        const x = lowX + ((highX - lowX) * i) / last;
        const y = lowY + ((highY - lowY) * j) / last;
        const along = (x - centreX) / (highX - lowX || 1);
        const across = (y - centreY) / (highY - lowY || 1);
        tries.push({ x, y, distance: along * along + across * across });
      }
    }
    tries.sort((a, b) => a.distance - b.distance);
    const radius = halfWidth * scale + gap;
    for (const at of tries) {
      if (!touches(points, radius, scale, at.x, at.y, solid))
        return viewAt(screen, scale, at.x, at.y);
    }
  }
  // Nowhere clear even at the smallest scale: the whole space, centred, as without cards.
  return viewAt(
    screen,
    full,
    (width - TRACK_SPACE.width * full) / 2,
    (height - TRACK_SPACE.height * full) / 2,
  );
}
