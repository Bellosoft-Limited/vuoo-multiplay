import { describe, expect, it } from 'vitest';

import { CONTACT_DISTANCE, crashCrossing, type CarMove } from './crossing.js';
import { buildTrack, poseAt } from './track.js';
import { TRACK_PRESETS } from './tracks/index.js';

const flat = buildTrack(TRACK_PRESETS.figure8Flat, 5);
const bridge = buildTrack(TRACK_PRESETS.figure8, 5);
const [crossing] = flat.crossings;
if (!crossing) throw new Error('figure8Flat has no crossing');

/** A 10 px move (a car at top speed in one step) centred on `s`, `laps` laps in. */
const through = (s: number, lane: number, laps = 0): CarMove => ({
  lane,
  from: s - 5 + laps * flat.length,
  to: s + 5 + laps * flat.length,
});

describe('flat crossings (GDD §6)', () => {
  /** The steps, among cars driven through at top speed (10 px a step), in which `a` and `b` crash. */
  const crashes = (
    track: typeof flat,
    a: { lane: number; s: number },
    b: { lane: number; s: number },
    laps = { a: 0, b: 0 },
  ): number[] => {
    const hits: number[] = [];
    for (let step = -12; step < 12; step++) {
      const move = (car: { lane: number; s: number }, lap: number): CarMove => ({
        lane: car.lane,
        from: car.s + step * 10 + lap * track.length,
        to: car.s + (step + 1) * 10 + lap * track.length,
      });
      if (crashCrossing(track, move(a, laps.a), move(b, laps.b))) hits.push(step);
    }
    return hits;
  };

  it('crashes two cars that reach the middle of a flat crossing together, one on each pass, once', () => {
    expect(
      crashes(flat, { lane: 2, s: crossing.sUnder }, { lane: 2, s: crossing.sOver }),
    ).toHaveLength(1);
    // Laps make no difference: only where the cars are on the lap.
    expect(
      crashes(
        flat,
        { lane: 2, s: crossing.sOver },
        { lane: 2, s: crossing.sUnder },
        { a: 3, b: 1 },
      ),
    ).toHaveLength(1);
    expect(
      crashCrossing(flat, through(crossing.sUnder - 15, 2), through(crossing.sOver - 15, 2)),
    ).toBe(crossing);
  });

  it('never crashes on a bridge', () => {
    const [over] = bridge.crossings;
    if (!over) throw new Error('figure8 has no crossing');
    expect(crashes(bridge, { lane: 2, s: over.sUnder }, { lane: 2, s: over.sOver })).toEqual([]);
  });

  it('lets cars through that pass the crossing at different times', () => {
    expect(
      crashes(flat, { lane: 2, s: crossing.sUnder }, { lane: 2, s: crossing.sOver - 120 }),
    ).toEqual([]);
  });

  it('can crash any lane of one pass with any lane of the other, at the right moment', () => {
    for (let a = 0; a < 5; a++) {
      for (let b = 0; b < 5; b++) {
        // Where lane `a` of the first pass meets lane `b` of the second: the car on `b` starts that far behind.
        const meet = [-80, -60, -40, -20, 0, 20, 40, 60, 80].some(
          (lag) =>
            crashes(flat, { lane: a, s: crossing.sUnder }, { lane: b, s: crossing.sOver + lag })
              .length === 1,
        );
        expect(meet, `lanes ${String(a)} and ${String(b)}`).toBe(true);
      }
    }
  });

  it('never crashes cars on the same pass, which run in their own slots', () => {
    expect(crashes(flat, { lane: 1, s: crossing.sUnder }, { lane: 2, s: crossing.sUnder })).toEqual(
      [],
    );
  });

  it('does not crash cars that start the step touching: put back where they crashed, they drive apart', () => {
    const still = (at: number): CarMove => ({ lane: 2, from: at, to: at + 3 });
    expect(crashCrossing(flat, still(crossing.sUnder), still(crossing.sOver))).toBeNull();
  });

  it('finds the contact during the step, not only at its ends', () => {
    // Each car crosses the middle within the step, but at its ends both are more than the contact distance away.
    const a: CarMove = { lane: 2, from: crossing.sUnder - 20, to: crossing.sUnder + 20 };
    const b: CarMove = { lane: 2, from: crossing.sOver - 20, to: crossing.sOver + 20 };
    const [a0, b0] = [poseAt(flat, a.from, 2), poseAt(flat, b.from, 2)];
    expect(Math.hypot(a0.x - b0.x, a0.y - b0.y)).toBeGreaterThan(CONTACT_DISTANCE);
    expect(crashCrossing(flat, a, b)).toBe(crossing);
  });
});
