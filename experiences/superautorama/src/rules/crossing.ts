// Flat crossings (GDD §6): both passes of a crossing at ground level, so two cars that meet there crash. Pure: the
// server decides crashes from the cars' moves in one step, with the same geometry every screen draws.
import { poseAt, wrapS, type TrackCrossing, type TrackGeometry } from './track.js';

/**
 * Two cars closer than this, centre to centre, touch (virtual pixels). The drawn cars are 32 × 17: crossing at an
 * angle they touch at about 17 to 32 px apart; this sits in between.
 */
export const CONTACT_DISTANCE = 22;

/** One car's move in a step: its lane and its distance along the track (laps included) before and after. */
export interface CarMove {
  readonly lane: number;
  readonly from: number;
  readonly to: number;
}

/** Signed shortest distance along the lap from `b` to `a`. */
function arcGap(track: TrackGeometry, a: number, b: number): number {
  return Math.abs(wrapS(a - b + track.length / 2, track.length) - track.length / 2);
}

/** How far along a pass, each side of the crossing, a car can still touch a car on the other pass. */
function reach(track: TrackGeometry, crossing: TrackCrossing): number {
  return track.halfWidth / Math.max(Math.sin(crossing.angle), 0.5) + CONTACT_DISTANCE;
}

/** Whether a move passes near `s` (either end, or across it) along the track. */
function near(track: TrackGeometry, move: CarMove, s: number, within: number): boolean {
  if (arcGap(track, move.from, s) < within || arcGap(track, move.to, s) < within) return true;
  // A move longer than the zone (never at the game's speeds) could jump it: check where it crosses `s`.
  const ahead = wrapS(s - move.from, track.length);
  return ahead <= move.to - move.from;
}

/**
 * How far apart two cars are when the step starts, and the least distance between them as they move in a straight
 * line from their `from` to their `to` poses.
 */
function approach(track: TrackGeometry, a: CarMove, b: CarMove): { start: number; least: number } {
  const a0 = poseAt(track, a.from, a.lane);
  const a1 = poseAt(track, a.to, a.lane);
  const b0 = poseAt(track, b.from, b.lane);
  const b1 = poseAt(track, b.to, b.lane);
  // Relative position at the start, and its change over the step.
  const px = a0.x - b0.x;
  const py = a0.y - b0.y;
  const vx = a1.x - a0.x - (b1.x - b0.x);
  const vy = a1.y - a0.y - (b1.y - b0.y);
  const speed = vx * vx + vy * vy;
  const t = speed > 0 ? Math.min(1, Math.max(0, -(px * vx + py * vy) / speed)) : 0;
  return { start: Math.hypot(px, py), least: Math.hypot(px + vx * t, py + vy * t) };
}

/**
 * The flat crossing where two cars come into contact during a step, or `null`. Only a car on one pass and a car on the
 * other can meet: cars on the same stretch of track run in their own slots. Cars already touching when the step starts
 * do not crash again (two cars put back on the track where they crashed drive apart).
 */
export function crashCrossing(track: TrackGeometry, a: CarMove, b: CarMove): TrackCrossing | null {
  for (const crossing of track.crossings) {
    if (!crossing.flat) continue;
    const within = reach(track, crossing);
    const across =
      (near(track, a, crossing.sUnder, within) && near(track, b, crossing.sOver, within)) ||
      (near(track, a, crossing.sOver, within) && near(track, b, crossing.sUnder, within));
    if (!across) continue;
    const { start, least } = approach(track, a, b);
    if (start >= CONTACT_DISTANCE && least < CONTACT_DISTANCE) return crossing;
  }
  return null;
}
