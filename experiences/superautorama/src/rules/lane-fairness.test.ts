// Lane fairness (GDD §5): a car's lane must not change its lap time, its curve limit or whether it deslots. Every
// check drives whole races through the public race API, fills every lane with the same throttle and compares the cars
// tick by tick.
import { describe, expect, it } from 'vitest';

import {
  superautoramaConfigurationSchema,
  SUPERAUTORAMA_EVENTS,
  THROTTLE_MAX,
  TRACK_PRESET_NAMES,
} from '../contracts.js';
import { msToTicks, speedLimit, V_MAX } from './physics.js';
import {
  connectParticipant,
  createRace,
  publicStateOf,
  setThrottle,
  startRace,
  stepRace,
  type Race,
  type RaceEvent,
  type RaceSettings,
} from './race.js';
import {
  buildTrack,
  curvatureAt,
  laneOffset,
  poseAt,
  type TrackGeometry,
  type TrackSpec,
} from './track.js';
import { TRACK_PRESETS } from './tracks/index.js';

const LANE_COUNTS = [2, 3, 4, 5] as const;
/** The lowest difficulty the configuration accepts (checked below). */
const MIN_DIFFICULTY = 0.5;
/** A race that has not ended after this many steps (five minutes) is a failure in itself. */
const MAX_TICKS = 5 * 60 * 60;

/** A circle of control points: the curvature is about 1 / radius everywhere, the start line included. */
function circle(radius: number): TrackSpec {
  const points: [number, number][] = [];
  for (let i = 0; i < 24; i += 1) {
    const angle = (i / 24) * 2 * Math.PI;
    points.push([800 + radius * Math.cos(angle), 450 + radius * Math.sin(angle)]);
  }
  return { points };
}

/** What one car looks like after one step. */
interface Frame {
  s: number;
  v: number;
  status: string;
  penaltyTicks: number;
  warn: boolean;
  lap: number;
}

interface Simulation {
  race: Race;
  track: TrackGeometry;
  goTick: number;
  /** One entry per step after "go", each with one frame per car in lane order. */
  frames: Frame[][];
  /** Every event, with the tick it happened on. */
  events: { tick: number; event: RaceEvent }[];
}

interface SimulationOptions {
  spec: TrackSpec;
  lanes: number;
  /** Throttle level for a lane, by steps since "go" (negative during the countdown). */
  throttle: (sinceGo: number, lane: number) => number;
  settings?: Partial<RaceSettings>;
  seed?: number;
}

/** Fills every lane, starts the race and steps it until the results, sending each lane's throttle every step. */
function simulate({
  spec,
  lanes,
  throttle,
  settings = {},
  seed = 0,
}: SimulationOptions): Simulation {
  const track = buildTrack(spec, lanes);
  const race = createRace(
    {
      lanes,
      laps: 2,
      difficulty: 1,
      deslotPenaltyMs: 1000,
      // Every car finishes: the race only ends when the last one crosses the line.
      finish: 'all',
      graceMs: 1000,
      throttleMode: 'analog',
      powerUps: false,
      mode: 'laps',
      ...settings,
    },
    track,
    seed,
  );
  const ids = Array.from({ length: lanes }, (_, lane) => `p-${lane}`);
  for (const id of ids) connectParticipant(race, { participantId: id, nickname: id });
  startRace(race);
  const goTick = race.goTick ?? 0;
  expect(race.cars.map((car) => car.lane)).toEqual(ids.map((_, lane) => lane));

  const frames: Frame[][] = [];
  const events: Simulation['events'] = [];
  let seq = 0;
  while (race.phase !== 'results' && race.tick < MAX_TICKS) {
    seq += 1;
    for (const car of race.cars) {
      setThrottle(race, car.participantId, throttle(race.tick - goTick, car.lane), seq);
    }
    for (const event of stepRace(race)) events.push({ tick: race.tick, event });
    if (race.tick <= goTick) continue;
    const lapOf = new Map(publicStateOf(race).cars.map((car) => [car.lane, car.lap]));
    frames.push(
      race.cars.map((car) => ({
        s: car.physics.s,
        v: car.physics.v,
        status: car.status,
        penaltyTicks: car.physics.penaltyTicks,
        warn: car.physics.warn,
        lap: lapOf.get(car.lane) ?? -1,
      })),
    );
  }
  expect(race.phase).toBe('results');
  return { race, track, goTick, frames, events };
}

/** The first step where some car differs from the car in lane 0, or `null` when they never do. */
function firstDivergence(simulation: Simulation): string | null {
  for (const [index, frame] of simulation.frames.entries()) {
    const [reference, ...others] = frame;
    for (const [offset, other] of others.entries()) {
      if (JSON.stringify(other) !== JSON.stringify(reference)) {
        return `step ${index + 1} after go, lane ${offset + 1}: ${JSON.stringify(other)} vs lane 0: ${JSON.stringify(reference)}`;
      }
    }
  }
  return null;
}

/** A lane's own events, without who or which lane, so lanes can be compared. */
function laneStory(simulation: Simulation, lane: number): unknown[] {
  const story: unknown[] = [];
  for (const { tick, event } of simulation.events) {
    if (event.type === SUPERAUTORAMA_EVENTS.carDeslotted && event.payload.lane === lane) {
      const { lap, s, cause } = event.payload;
      story.push({ tick, type: 'deslot', lap, s, cause });
    }
    if (event.type === SUPERAUTORAMA_EVENTS.lapCompleted && event.payload.lane === lane) {
      const { lap, lapMs } = event.payload;
      story.push({ tick, type: 'lap', lap, lapMs });
    }
  }
  return story;
}

/** Steps after "go" at which the car of `lane` went back on the track after a penalty. */
function returnTicks(simulation: Simulation, lane: number): number[] {
  const ticks: number[] = [];
  simulation.frames.forEach((frame, index) => {
    const before = simulation.frames[index - 1]?.[lane];
    if (before?.status === 'off' && frame[lane]?.status === 'run') ticks.push(index + 1);
  });
  return ticks;
}

function deslotTicks(simulation: Simulation, lane: number): number[] {
  return simulation.events
    .filter(
      ({ event }) =>
        event.type === SUPERAUTORAMA_EVENTS.carDeslotted && event.payload.lane === lane,
    )
    .map(({ tick }) => tick - simulation.goTick);
}

function finishResults(simulation: Simulation) {
  const finished = simulation.events.find(
    ({ event }) => event.type === SUPERAUTORAMA_EVENTS.raceFinished,
  );
  if (finished?.event.type !== SUPERAUTORAMA_EVENTS.raceFinished) throw new Error('no results');
  return finished.event.payload.results;
}

/** Everything that must hold when every lane got the same throttle. */
function expectLanesEqual(simulation: Simulation): void {
  expect(firstDivergence(simulation)).toBeNull();
  const lanes = simulation.race.cars.length;
  const reference = laneStory(simulation, 0);
  for (let lane = 1; lane < lanes; lane += 1)
    expect(laneStory(simulation, lane)).toEqual(reference);
  const finishTicks = new Set(simulation.race.cars.map((car) => car.finishTick));
  expect(finishTicks.size).toBe(1);
  expect([...finishTicks][0]).not.toBeNull();
  const raceMs = new Set(finishResults(simulation).map((row) => row.raceMs));
  expect(raceMs.size).toBe(1);
}

const fullThrottle = () => THROTTLE_MAX;

describe('where the lane enters the simulation', () => {
  it('accepts the lowest difficulty used below and nothing lower', () => {
    expect(superautoramaConfigurationSchema.safeParse({ difficulty: MIN_DIFFICULTY }).success).toBe(
      true,
    );
    expect(
      superautoramaConfigurationSchema.safeParse({ difficulty: MIN_DIFFICULTY - 0.01 }).success,
    ).toBe(false);
  });

  it.each(TRACK_PRESET_NAMES)(
    '%s: the centre line the cars run on is the same for every lane count',
    (name) => {
      const reference = buildTrack(TRACK_PRESETS[name], 1);
      for (const lanes of LANE_COUNTS) {
        const track = buildTrack(TRACK_PRESETS[name], lanes);
        expect(track.length).toBe(reference.length);
        expect(track.samples).toEqual(reference.samples);
      }
    },
  );
});

describe.each(TRACK_PRESET_NAMES)('full throttle at the lowest difficulty on %s', (name) => {
  it.each(LANE_COUNTS)('%i lanes: nobody deslots and every car finishes together', (lanes) => {
    const simulation = simulate({
      spec: TRACK_PRESETS[name],
      lanes,
      throttle: fullThrottle,
      settings: { difficulty: MIN_DIFFICULTY, laps: 3 },
    });
    expect(deslotTicks(simulation, 0)).toEqual([]);
    expectLanesEqual(simulation);
  });
});

describe('a dead heat', () => {
  // Same throttle in every lane gives the same `s` on every step, so the cars cross the line together. No lane may
  // break the tie: the first player to join must not always win. This happens in practice on an easy room (`hold`
  // throttle, the lowest difficulty), where `rectangle` is flat out and two players who press before "go" and never lift
  // cross together.
  it.each([
    { name: 'rectangle', difficulty: MIN_DIFFICULTY, throttleMode: 'hold' },
    { name: 'classic', difficulty: MIN_DIFFICULTY, throttleMode: 'analog' },
  ] as const)(
    'on $name at difficulty $difficulty ($throttleMode) gives every tied car the same position',
    ({ name, difficulty, throttleMode }) => {
      const simulation = simulate({
        spec: TRACK_PRESETS[name],
        lanes: 5,
        throttle: fullThrottle,
        settings: { difficulty, throttleMode, laps: 1 },
      });
      expect(deslotTicks(simulation, 0)).toEqual([]);
      expectLanesEqual(simulation);
      const positions = finishResults(simulation).map((row) => [row.lane, row.position]);
      expect(positions).toEqual([0, 1, 2, 3, 4].map((lane) => [lane, 1]));
    },
  );
});

describe('the same deslots in every lane', () => {
  const difficulties = [1, 1.5, 2] as const;
  const penalties = [0, 500, 2000] as const;
  const cases = TRACK_PRESET_NAMES.flatMap((name) =>
    LANE_COUNTS.flatMap((lanes, laneIndex) =>
      difficulties.map((difficulty, index) => ({
        name,
        lanes,
        difficulty,
        penaltyMs: penalties[(laneIndex + index) % penalties.length] ?? 0,
      })),
    ),
  );

  it.each(cases)(
    '$name, $lanes lanes, difficulty $difficulty, $penaltyMs ms penalty',
    ({ name, difficulty, lanes, penaltyMs }) => {
      const simulation = simulate({
        spec: TRACK_PRESETS[name],
        lanes,
        throttle: fullThrottle,
        settings: { difficulty, deslotPenaltyMs: penaltyMs, laps: 2 },
      });
      const deslots = deslotTicks(simulation, 0);
      // Full throttle deslots wherever the tightest bend's limit is under the top speed.
      const tightest = Math.max(...simulation.track.samples.map((p) => Math.abs(p.curvature)));
      expect(deslots.length > 0).toBe(speedLimit(tightest, difficulty) < V_MAX);
      expectLanesEqual(simulation);
      const penaltyTicks = msToTicks(penaltyMs);
      for (let lane = 0; lane < lanes; lane += 1) {
        expect(deslotTicks(simulation, lane)).toEqual(deslots);
        // Each car sits out exactly the penalty and comes back on the same step as the others.
        expect(returnTicks(simulation, lane)).toEqual(
          penaltyTicks === 0 ? [] : deslots.map((tick) => tick + penaltyTicks),
        );
      }
    },
  );
});

describe('partial throttle', () => {
  const pattern = [32, 32, 0, 20, 12, 28, 32, 4, 24, 16];
  /** A scripted thumb: a new level every 23 steps, the same for every lane. */
  const scripted = (sinceGo: number) =>
    pattern[Math.floor(Math.max(0, sinceGo) / 23) % pattern.length] ?? 0;

  const cases = (['classic', 'figure8', 'hairpins'] as const).flatMap((name) =>
    [8, 16, 24].map((level) => ({ name, level })),
  );

  it.each(cases)('$name at a constant level $level, 5 lanes', ({ name, level }) => {
    expectLanesEqual(
      simulate({
        spec: TRACK_PRESETS[name],
        lanes: 5,
        throttle: () => level,
        settings: { difficulty: 2, laps: 1 },
      }),
    );
  });

  it.each(['classic', 'figure8', 'hairpins', 'grandprix'] as const)(
    '%s with a scripted throttle, in both throttle modes',
    (name) => {
      for (const throttleMode of ['analog', 'hold'] as const) {
        const simulation = simulate({
          spec: TRACK_PRESETS[name],
          lanes: 5,
          throttle: scripted,
          settings: { difficulty: 1.5, laps: 2, throttleMode },
        });
        expect(deslotTicks(simulation, 0).length).toBeGreaterThan(0);
        expectLanesEqual(simulation);
      }
    },
  );
});

describe('edge cases', () => {
  it('the outer lanes of a 5-lane hairpin are drawn far apart but deslot together', () => {
    const track = buildTrack(TRACK_PRESETS.hairpins, 5);
    const tightest = track.samples.reduce((a, b) =>
      Math.abs(b.curvature) > Math.abs(a.curvature) ? b : a,
    );
    // Drawn 44 px either side of the centre line: radii of about 32 and 120 px around a 76 px bend.
    const inner = poseAt(track, tightest.s, 0);
    const outer = poseAt(track, tightest.s, 4);
    expect(Math.hypot(outer.x - inner.x, outer.y - inner.y)).toBeCloseTo(
      laneOffset(5, 4) - laneOffset(5, 0),
      6,
    );
    expect(speedLimit(curvatureAt(track, tightest.s), 1)).toBeLessThan(V_MAX);

    const simulation = simulate({
      spec: TRACK_PRESETS.hairpins,
      lanes: 5,
      throttle: fullThrottle,
      settings: { difficulty: 1, laps: 1 },
    });
    expectLanesEqual(simulation);
    // The tightest hairpin: the run of samples around its apex tighter than a 150 px radius.
    const apex = track.samples.indexOf(tightest);
    let first = apex;
    let last = apex;
    while (Math.abs(track.samples[first - 1]?.curvature ?? 0) > 1 / 150) first -= 1;
    while (Math.abs(track.samples[last + 1]?.curvature ?? 0) > 1 / 150) last += 1;
    const from = track.samples[first]?.s ?? 0;
    const to = track.samples[last]?.s ?? 0;
    // Some deslot happens in that hairpin, for lane 0 and lane 4 alike.
    const near = (lane: number) =>
      simulation.events.filter(
        ({ event }) =>
          event.type === SUPERAUTORAMA_EVENTS.carDeslotted &&
          event.payload.lane === lane &&
          event.payload.s >= from &&
          event.payload.s <= to,
      ).length;
    expect(near(0)).toBeGreaterThan(0);
    expect(near(4)).toBe(near(0));
  });

  it('a deslot on the step that crosses the finish line ends the race the same way in every lane', () => {
    // On a circle the start line is in the curve, so a car can fly off on the very step it finishes. Look for a
    // difficulty where that happens on the last lap.
    let found = false;
    for (let difficulty = 1; difficulty <= 2 && !found; difficulty += 0.05) {
      const simulation = simulate({
        spec: circle(150),
        lanes: 5,
        throttle: fullThrottle,
        settings: { difficulty, deslotPenaltyMs: 1000, laps: 2 },
      });
      const finishTick = simulation.race.cars[0]?.finishTick ?? null;
      if (finishTick === null) continue;
      const last = deslotTicks(simulation, 0).at(-1);
      if (last !== finishTick - simulation.goTick) continue;
      found = true;
      expectLanesEqual(simulation);
      for (let lane = 0; lane < 5; lane += 1) {
        expect(deslotTicks(simulation, lane).at(-1)).toBe(last);
      }
    }
    expect(found).toBe(true);
  });

  it.each([...TRACK_PRESET_NAMES, 'circle'] as const)(
    '%s: the curvature is periodic and continuous across the lap seam',
    (name) => {
      const track = buildTrack(name === 'circle' ? circle(150) : TRACK_PRESETS[name], 5);
      const { length, samples } = track;
      for (let lap = 0; lap <= 20; lap += 1) {
        for (let d = -48; d <= 48; d += 1.25) {
          expect(curvatureAt(track, lap * length + d)).toBeCloseTo(curvatureAt(track, d), 12);
        }
      }
      // The step from the last sample to the first is no bigger than any other step of the table.
      const jumps = samples.map((sample, i) =>
        Math.abs((samples[(i + 1) % samples.length]?.curvature ?? 0) - sample.curvature),
      );
      const seam = jumps.at(-1) ?? 0;
      expect(seam).toBeLessThanOrEqual(Math.max(...jumps.slice(0, -1)));
      expect(curvatureAt(track, length - 1e-9)).toBeCloseTo(curvatureAt(track, 0), 9);
    },
  );
});

describe('power-ups on a line crossed together', () => {
  // Lane `behind` lifts to level 31 for its first 70 steps: it ends up 0.1 px behind the other car and both cross the
  // first lap line on the same step, where each draws a power-up by its place. The car behind is last of two, whose
  // draw weights give a banana a third of the time; the leader's never do. Places must be taken after every car has
  // moved: a car ranked with its new `s` against another's old one would draw as the leader although it is behind.
  function behindCarDraws(behind: number): string[] {
    const draws: string[] = [];
    for (let seed = 0; seed < 100; seed += 1) {
      const simulation = simulate({
        spec: TRACK_PRESETS.rectangle,
        lanes: 2,
        throttle: (sinceGo, lane) =>
          lane === behind && sinceGo < 70 ? THROTTLE_MAX - 1 : THROTTLE_MAX,
        settings: { difficulty: MIN_DIFFICULTY, laps: 2, powerUps: true },
        seed,
      });
      const awards = simulation.events.flatMap(({ tick, event }) =>
        event.type === SUPERAUTORAMA_EVENTS.powerUpAwarded ? [{ tick, ...event.payload }] : [],
      );
      const mine = awards.find((award) => award.lane === behind);
      const theirs = awards.find((award) => award.lane !== behind);
      if (!mine || !theirs) throw new Error('no draw');
      // The setup really is a near tie: the same step, the car behind by less than a step's travel.
      expect(mine.tick).toBe(theirs.tick);
      const frame = simulation.frames[mine.tick - simulation.goTick - 1];
      const gap = (frame?.[1 - behind]?.s ?? 0) - (frame?.[behind]?.s ?? 0);
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThan(1);
      draws.push(mine.powerUp);
    }
    return draws;
  }

  it.each([0, 1])('the car behind in lane %i draws as the last car, not the leader', (behind) => {
    expect(behindCarDraws(behind)).toContain('banana');
  });
});
