import { describe, expect, it } from 'vitest';

import { SUPERAUTORAMA_EVENTS, THROTTLE_MAX, WIRE_SCALE } from '../contracts.js';
import { msToTicks } from './physics.js';
import { BANANA_LEAD, BOOST_TICKS, createRng, SHIELD_TICKS } from './powerups.js';
import {
  abortRace,
  connectParticipant,
  COUNTDOWN_TICKS,
  createRace,
  DISCONNECT_GRACE_TICKS,
  disconnectParticipant,
  privateStateOf,
  publicStateOf,
  removeParticipant,
  RESULTS_TICKS,
  setThrottle,
  startRace,
  stepRace,
  usePowerUp,
  type Race,
  type RaceEvent,
  type RaceSettings,
} from './race.js';
import { crashCrossing } from './crossing.js';
import { buildTrack, type TrackGeometry } from './track.js';
import { TRACK_PRESETS } from './tracks/index.js';

/** A circle of control points: curvature about 1 / radius everywhere, so the curve limit is the same all round. */
function circle(radius: number): TrackGeometry {
  const points: [number, number][] = [];
  for (let i = 0; i < 24; i += 1) {
    const angle = (i / 24) * 2 * Math.PI;
    points.push([800 + radius * Math.cos(angle), 450 + radius * Math.sin(angle)]);
  }
  return buildTrack({ points }, 5);
}

// Radius 300: the limit is about 407 px/s, so level 20 (375 px/s) is safe and full throttle flies off.
const TRACK = circle(300);
const SAFE = 20;
const SLOWER = 16;

const ana = { participantId: 'p-ana', nickname: 'Ana' };
const bia = { participantId: 'p-bia', nickname: 'Bia' };
const cai = { participantId: 'p-cai', nickname: 'Cai' };

function race(settings: Partial<RaceSettings> = {}, players = [ana, bia]): Race {
  const created = createRace(
    {
      lanes: 5,
      laps: 1,
      // Strict enough that the radius-300 test circle has a curve limit (~435 px/s): SAFE holds, full throttle flies.
      difficulty: 2,
      deslotPenaltyMs: 1000,
      finish: 'first',
      graceMs: 2000,
      throttleMode: 'analog',
      powerUps: false,
      mode: 'laps',
      ...settings,
    },
    TRACK,
  );
  for (const player of players) connectParticipant(created, player);
  return created;
}

function steps(target: Race, count: number): RaceEvent[] {
  const events: RaceEvent[] = [];
  for (let i = 0; i < count; i += 1) events.push(...stepRace(target));
  return events;
}

/** Steps until the predicate holds (at most a minute of race). */
function until(target: Race, done: () => boolean): RaceEvent[] {
  const events: RaceEvent[] = [];
  for (let i = 0; i < 60 * 60 && !done(); i += 1) events.push(...stepRace(target));
  expect(done()).toBe(true);
  return events;
}

/** Starts the race and runs the countdown to "go". */
function toGo(target: Race): void {
  expect(startRace(target)).toMatchObject({ type: SUPERAUTORAMA_EVENTS.raceStarted });
  steps(target, COUNTDOWN_TICKS);
  expect(target.phase).toBe('racing');
}

let seq = 0;
const throttle = (target: Race, who: { participantId: string }, level: number) =>
  setThrottle(target, who.participantId, level, ++seq);

const ofType = <T extends RaceEvent['type']>(events: RaceEvent[], type: T) =>
  events.filter((event): event is Extract<RaceEvent, { type: T }> => event.type === type);

describe('seats and lanes', () => {
  it('gives each newcomer the lowest free lane and queues the rest when the track is full', () => {
    const r = race({ lanes: 2 }, [ana, bia, cai]);
    const state = publicStateOf(r);
    expect(state.seats.map((seat) => [seat.nickname, seat.lane])).toEqual([
      ['Ana', 0],
      ['Bia', 1],
    ]);
    expect(state.waiting).toEqual([{ participantId: 'p-cai', nickname: 'Cai' }]);
    expect(privateStateOf(r, 'p-cai')).toMatchObject({ lane: null, waitingPosition: 1 });
    expect(privateStateOf(r, 'p-bia')).toMatchObject({ lane: 1, waitingPosition: null });
  });

  it('keeps the lane across a disconnection and frees it at once when leaving in the lobby', () => {
    const r = race({ lanes: 2 }, [ana, bia, cai]);
    disconnectParticipant(r, 'p-ana');
    expect(publicStateOf(r).seats[0]).toMatchObject({ lane: 0, online: false });
    connectParticipant(r, ana);
    expect(publicStateOf(r).seats[0]).toMatchObject({
      participantId: 'p-ana',
      lane: 0,
      online: true,
    });

    removeParticipant(r, 'p-ana');
    const state = publicStateOf(r);
    expect(state.seats.map((seat) => [seat.nickname, seat.lane])).toEqual([
      ['Cai', 0],
      ['Bia', 1],
    ]);
    expect(state.waiting).toEqual([]);
    expect(JSON.stringify(state)).not.toContain('Ana');
    expect(privateStateOf(r, 'p-ana')).toBeNull();
  });

  it('seats a player who joins mid-race but keeps them out of it until the next one', () => {
    const r = race();
    toGo(r);
    connectParticipant(r, cai);
    expect(privateStateOf(r, 'p-cai')).toMatchObject({ lane: 2, inRace: false, status: null });
    expect(publicStateOf(r).cars.map((car) => car.lane)).toEqual([0, 1]);
    expect(throttle(r, cai, THROTTLE_MAX)).toEqual({ refused: expect.any(String) as string });
  });

  it('marks a player who leaves mid-race DNF and frees the lane only when the race ends', () => {
    const r = race({ lanes: 2 }, [ana, bia, cai]);
    toGo(r);
    removeParticipant(r, 'p-bia');
    let state = publicStateOf(r);
    expect(state.cars[1]).toMatchObject({ lane: 1, participantId: '', status: 'dnf' });
    expect(state.waiting.map((entry) => entry.nickname)).toEqual(['Cai']);
    expect(JSON.stringify(state)).not.toMatch(/p-bia|Bia/);

    throttle(r, ana, SAFE);
    const events = until(r, () => r.phase === 'results');
    const [finished] = ofType(events, SUPERAUTORAMA_EVENTS.raceFinished);
    expect(
      finished?.payload.results.map((row) => [
        row.participantId,
        row.position,
        row.raceMs === null,
      ]),
    ).toEqual([
      ['p-ana', 1, false],
      ['', 2, true],
    ]);
    state = publicStateOf(r);
    expect(state.seats.map((seat) => [seat.nickname, seat.lane])).toEqual([
      ['Ana', 0],
      ['Cai', 1],
    ]);
    expect(JSON.stringify(state)).not.toMatch(/p-bia|Bia/);
  });
});

describe('race flow', () => {
  it('refuses to start with nobody in a lane or outside the lobby', () => {
    expect(startRace(race({}, []))).toEqual({ refused: expect.any(String) as string });
    const r = race();
    expect(startRace(r)).toMatchObject({
      payload: {
        raceId: 1,
        lanes: [
          { participantId: 'p-ana', lane: 0 },
          { participantId: 'p-bia', lane: 1 },
        ],
      },
    });
    expect(startRace(r)).toHaveProperty('refused');
  });

  it('counts down 3 s with the cars on the line; throttle sent then applies from "go"', () => {
    const r = race();
    startRace(r);
    let state = publicStateOf(r);
    expect(state).toMatchObject({ phase: 'countdown', goTick: COUNTDOWN_TICKS });
    expect(throttle(r, ana, THROTTLE_MAX)).toBe('applied');
    steps(r, COUNTDOWN_TICKS - 1);
    expect(r.phase).toBe('countdown');
    steps(r, 1);
    state = publicStateOf(r);
    expect(state.phase).toBe('racing');
    expect(state.cars[0]).toMatchObject({ s: 0, v: 0, throttle: THROTTLE_MAX });
    steps(r, 1);
    expect(publicStateOf(r).cars[0]?.v).toBeGreaterThan(0);
    expect(publicStateOf(r).cars[1]?.v).toBe(0);
  });

  it('in a hold room any press is full throttle; an analog room keeps the level', () => {
    const hold = race({ throttleMode: 'hold' }, [ana]);
    toGo(hold);
    expect(throttle(hold, ana, 4)).toBe('applied');
    expect(publicStateOf(hold).cars[0]?.throttle).toBe(THROTTLE_MAX);
    throttle(hold, ana, 0);
    expect(publicStateOf(hold).cars[0]?.throttle).toBe(0);
    const analog = race({ throttleMode: 'analog' }, [ana]);
    toGo(analog);
    throttle(analog, ana, 4);
    expect(publicStateOf(analog).cars[0]?.throttle).toBe(4);
  });

  it('refuses throttle in the lobby and the results, and ignores an older seq', () => {
    const r = race();
    expect(setThrottle(r, 'p-ana', THROTTLE_MAX, 1)).toHaveProperty('refused');
    toGo(r);
    expect(setThrottle(r, 'p-ana', SAFE, 10)).toBe('applied');
    expect(setThrottle(r, 'p-ana', 0, 9)).toBe('ignored');
    expect(setThrottle(r, 'p-ana', 0, 10)).toBe('ignored');
    expect(publicStateOf(r).cars[0]?.throttle).toBe(SAFE);
    until(r, () => r.phase === 'results');
    expect(setThrottle(r, 'p-ana', THROTTLE_MAX, 11)).toHaveProperty('refused');
  });

  it('a disconnect drops the throttle to 0; a reconnected phone may count its seq again', () => {
    const r = race({ finish: 'all' }, [ana, bia]);
    toGo(r);
    expect(setThrottle(r, 'p-ana', SAFE, 50)).toBe('applied');
    steps(r, 30);
    disconnectParticipant(r, 'p-ana');
    expect(publicStateOf(r).cars[0]?.throttle).toBe(0);
    connectParticipant(r, ana);
    expect(setThrottle(r, 'p-ana', SAFE, 1)).toBe('applied');
  });

  it('counts laps with their time and returns to the lobby 10 s after the results', () => {
    const r = race({ laps: 2 }, [ana]);
    toGo(r);
    throttle(r, ana, SAFE);
    const events = until(r, () => r.phase === 'results');
    const laps = ofType(events, SUPERAUTORAMA_EVENTS.lapCompleted).map((event) => event.payload);
    const lapMs = (index: number) => laps[index]?.lapMs ?? Number.NaN;
    expect(laps.map((lap) => lap.lap)).toEqual([1, 2]);
    // The second lap starts at full speed, so it is quicker.
    expect(lapMs(1)).toBeLessThan(lapMs(0));
    const state = publicStateOf(r);
    expect(state.results).toEqual([
      {
        participantId: 'p-ana',
        nickname: 'Ana',
        lane: 0,
        position: 1,
        raceMs: lapMs(0) + lapMs(1),
        bestLapMs: lapMs(1),
        points: null,
        outLap: null,
      },
    ]);
    expect(state.resultsEndTick).toBe(r.tick + RESULTS_TICKS);
    expect(privateStateOf(r, 'p-ana')).toMatchObject({
      phase: 'results',
      status: 'fin',
      lap: 2,
      result: { position: 1, bestLapMs: lapMs(1) },
    });
    steps(r, RESULTS_TICKS);
    expect(publicStateOf(r)).toMatchObject({
      phase: 'lobby',
      cars: [],
      results: null,
      goTick: null,
    });
  });
});

describe('end rules', () => {
  function twoCarRace(settings: Partial<RaceSettings>) {
    const r = race(settings);
    toGo(r);
    throttle(r, ana, SAFE);
    throttle(r, bia, SLOWER);
    return r;
  }

  it('first: ends when the first car finishes; the rest are DNF by distance', () => {
    const r = twoCarRace({ finish: 'first' });
    const events = until(r, () => r.phase === 'results');
    const results = publicStateOf(r).results ?? [];
    expect(results.map((row) => [row.nickname, row.position, row.raceMs === null])).toEqual([
      ['Ana', 1, false],
      ['Bia', 2, true],
    ]);
    expect(publicStateOf(r).cars.map((car) => car.status)).toEqual(['fin', 'dnf']);
    const [finished] = ofType(events, SUPERAUTORAMA_EVENTS.raceFinished);
    expect(finished?.payload.results[0]?.raceMs).toBe(results[0]?.raceMs);
  });

  it('grace: the others have graceMs to finish', () => {
    const r = twoCarRace({ finish: 'grace', graceMs: 5000 });
    until(r, () => r.graceEndTick !== null);
    expect(r.graceEndTick).toBe(r.tick + msToTicks(5000));
    expect(r.phase).toBe('racing');
    until(r, () => r.phase === 'results');
    expect(publicStateOf(r).cars.map((car) => car.status)).toEqual(['fin', 'fin']);

    const short = twoCarRace({ finish: 'grace', graceMs: 1000 });
    until(short, () => short.graceEndTick !== null);
    const graceEnd = short.graceEndTick;
    until(short, () => short.phase === 'results');
    expect(short.tick).toBe(graceEnd);
    expect(publicStateOf(short).cars.map((car) => car.status)).toEqual(['fin', 'dnf']);
  });

  it('all: waits for every car, and for a disconnected one only DISCONNECT_GRACE_TICKS', () => {
    const r = twoCarRace({ finish: 'all' });
    until(r, () => publicStateOf(r).cars[0]?.status === 'fin');
    steps(r, 10);
    expect(r.phase).toBe('racing');
    disconnectParticipant(r, 'p-bia');
    steps(r, DISCONNECT_GRACE_TICKS - 1);
    expect(r.phase).toBe('racing');
    steps(r, 1);
    expect(r.phase).toBe('results');
    expect(publicStateOf(r).results?.map((row) => row.raceMs === null)).toEqual([false, true]);
  });

  it('a solo player who reconnects within the grace carries on', () => {
    for (const finish of ['first', 'grace', 'all'] as const) {
      const r = race({ finish, laps: 3 }, [ana]);
      toGo(r);
      throttle(r, ana, SAFE);
      steps(r, 60);
      disconnectParticipant(r, 'p-ana');
      steps(r, 5 * 60);
      expect(r.phase).toBe('racing');
      connectParticipant(r, ana);
      // A second short disconnection gets the whole grace again.
      disconnectParticipant(r, 'p-ana');
      steps(r, DISCONNECT_GRACE_TICKS - 1);
      expect(r.phase).toBe('racing');
      connectParticipant(r, ana);
      expect(setThrottle(r, 'p-ana', SAFE, 0)).toBe('applied');
      until(r, () => r.phase === 'results');
      expect(publicStateOf(r).results?.[0]?.raceMs).not.toBeNull();
    }
  });

  it('a solo player disconnected for the whole grace ends the race as DNF, under every rule', () => {
    for (const finish of ['first', 'grace', 'all'] as const) {
      const r = race({ finish }, [ana]);
      toGo(r);
      throttle(r, ana, SAFE);
      steps(r, 60);
      disconnectParticipant(r, 'p-ana');
      steps(r, DISCONNECT_GRACE_TICKS);
      expect(r.phase).toBe('results');
      expect(publicStateOf(r).results).toMatchObject([{ position: 1, raceMs: null }]);
    }
  });

  it('a player who leaves stops holding the race open at once', () => {
    for (const finish of ['first', 'grace', 'all'] as const) {
      const r = race({ finish }, [ana, bia]);
      toGo(r);
      throttle(r, ana, SAFE);
      steps(r, 60);
      removeParticipant(r, 'p-bia');
      steps(r, 1);
      expect(r.phase).toBe('racing');
      removeParticipant(r, 'p-ana');
      steps(r, 1);
      expect(r.phase).toBe('results');
    }
  });

  it('all: ends when every car still in the race has finished', () => {
    const r = twoCarRace({ finish: 'all' });
    const finishedAt: number[] = [];
    until(r, () => {
      for (const car of publicStateOf(r).cars) {
        if (car.status === 'fin' && finishedAt.length < 2 && !finishedAt.includes(car.lane)) {
          finishedAt.push(car.lane);
        }
      }
      return r.phase === 'results';
    });
    expect(finishedAt).toEqual([0, 1]);
    expect(publicStateOf(r).results?.every((row) => row.raceMs !== null)).toBe(true);
  });

  it('ranks a car whose player left after the unfinished ones', () => {
    const r = race({ finish: 'first' }, [ana, bia, cai]);
    toGo(r);
    throttle(r, ana, SAFE);
    throttle(r, bia, SAFE);
    throttle(r, cai, SLOWER);
    steps(r, 120);
    removeParticipant(r, 'p-bia');
    const events = until(r, () => r.phase === 'results');
    const [finished] = ofType(events, SUPERAUTORAMA_EVENTS.raceFinished);
    expect(finished?.payload.results.map((row) => row.participantId)).toEqual([
      'p-ana',
      'p-cai',
      '',
    ]);
  });
});

describe('deslot', () => {
  it('flies off above the curve limit, serves the penalty and goes on at the same distance', () => {
    const r = race({ deslotPenaltyMs: 1000 }, [ana]);
    toGo(r);
    throttle(r, ana, THROTTLE_MAX);
    const events = until(r, () => publicStateOf(r).cars[0]?.status === 'off');
    const [deslot] = ofType(events, SUPERAUTORAMA_EVENTS.carDeslotted);
    expect(deslot?.payload).toMatchObject({ raceId: 1, participantId: 'p-ana', lane: 0, lap: 0 });
    const car = publicStateOf(r).cars[0];
    if (!car || !deslot) throw new Error('no deslot');
    expect(car).toMatchObject({ v: 0, penaltyTicks: 60, warn: false });
    expect(car.s / WIRE_SCALE).toBeCloseTo(deslot.payload.s, 0);
    expect(privateStateOf(r, 'p-ana')).toMatchObject({ status: 'off', penaltyTicks: 60 });
    steps(r, 59);
    expect(publicStateOf(r).cars[0]).toMatchObject({ status: 'off', s: car.s, penaltyTicks: 1 });
    steps(r, 1);
    expect(publicStateOf(r).cars[0]).toMatchObject({ status: 'run', s: car.s, v: 0 });
  });

  it('shows the warning tell before flying off', () => {
    const r = race({}, [ana]);
    toGo(r);
    throttle(r, ana, THROTTLE_MAX);
    let warned = false;
    until(r, () => {
      const car = publicStateOf(r).cars[0];
      warned ||= car?.warn === true;
      return car?.status === 'off';
    });
    expect(warned).toBe(true);
  });
});

describe('flat crossings (GDD §6)', () => {
  /**
   * A race on `spec` with Ana and Bia flat out (600 px/s, 10 px a step) towards its crossing, one on each pass, timed
   * to meet there when the crossing is flat.
   */
  function meeting(spec: (typeof TRACK_PRESETS)['figure8']) {
    const track = buildTrack(spec, 5);
    const flatTrack = buildTrack({ ...spec, flat: [0] }, 5);
    const [crossing] = flatTrack.crossings;
    if (!crossing) throw new Error('no crossing');
    const r = createRace(
      {
        lanes: 5,
        laps: 3,
        difficulty: 1,
        deslotPenaltyMs: 1000,
        finish: 'first',
        graceMs: 2000,
        throttleMode: 'analog',
        powerUps: false,
        mode: 'laps',
      },
      track,
    );
    connectParticipant(r, ana);
    connectParticipant(r, bia);
    toGo(r);
    const [a, b] = r.cars;
    if (!a || !b) throw new Error('no cars');
    // The lag between the two cars that makes them meet, found on the flat version of the track.
    const start = { a: crossing.sUnder - 150, b: crossing.sOver - 150 };
    const lag = Array.from({ length: 101 }, (_, i) => (i - 50) * 2).find((candidate) =>
      Array.from({ length: 30 }, (_, step) => step).some((step) =>
        crashCrossing(
          flatTrack,
          { lane: a.lane, from: start.a + step * 10, to: start.a + (step + 1) * 10 },
          {
            lane: b.lane,
            from: start.b + candidate + step * 10,
            to: start.b + candidate + (step + 1) * 10,
          },
        ),
      ),
    );
    if (lag === undefined) throw new Error('the lanes never meet');
    a.physics.s = start.a;
    b.physics.s = start.b + lag;
    for (const car of [a, b]) car.physics.v = 600;
    throttle(r, ana, THROTTLE_MAX);
    throttle(r, bia, THROTTLE_MAX);
    return { r, a, b };
  }

  it('crashes both cars that meet at a flat crossing', () => {
    const { r, a, b } = meeting(TRACK_PRESETS.figure8Flat);
    const crashes = ofType(steps(r, 40), SUPERAUTORAMA_EVENTS.carDeslotted);
    expect(crashes.map((event) => [event.payload.participantId, event.payload.cause])).toEqual([
      ['p-ana', 'crash'],
      ['p-bia', 'crash'],
    ]);
    expect(privateStateOf(r, 'p-ana')).toMatchObject({ status: 'off', offCause: 'crash' });
    expect([a.physics.off, b.physics.off]).toEqual([true, true]);
  });

  it('lets the same cars through on the bridge', () => {
    const { r } = meeting(TRACK_PRESETS.figure8);
    expect(ofType(steps(r, 40), SUPERAUTORAMA_EVENTS.carDeslotted)).toEqual([]);
  });

  it('spares a shielded car, whose shield ends; the other still crashes', () => {
    const { r, a, b } = meeting(TRACK_PRESETS.figure8Flat);
    a.powerUps.shieldTicks = 300;
    const crashes = ofType(steps(r, 40), SUPERAUTORAMA_EVENTS.carDeslotted);
    expect(crashes.map((event) => event.payload.participantId)).toEqual(['p-bia']);
    expect(a.physics.off).toBe(false);
    expect(a.powerUps.shieldTicks).toBe(0);
    expect(b.physics.off).toBe(true);
  });

  it('lets a car through whose phone dropped: it is not on the track for the others', () => {
    const { r } = meeting(TRACK_PRESETS.figure8Flat);
    disconnectParticipant(r, 'p-bia');
    expect(ofType(steps(r, 40), SUPERAUTORAMA_EVENTS.carDeslotted)).toEqual([]);
  });

  it('puts both back on the track after the penalty without crashing them again', () => {
    const { r } = meeting(TRACK_PRESETS.figure8Flat);
    steps(r, 40);
    throttle(r, ana, THROTTLE_MAX);
    throttle(r, bia, THROTTLE_MAX);
    const after = ofType(steps(r, 60 + 120), SUPERAUTORAMA_EVENTS.carDeslotted);
    expect(after.filter((event) => event.payload.cause === 'crash')).toEqual([]);
  });
});

describe('abort', () => {
  it('returns to the lobby from the countdown and the race, discarding the best laps', () => {
    const r = race({ laps: 3 }, [ana]);
    startRace(r);
    expect(abortRace(r)).toEqual({
      type: SUPERAUTORAMA_EVENTS.raceAborted,
      payload: { raceId: 1 },
    });
    expect(publicStateOf(r)).toMatchObject({ phase: 'lobby', cars: [] });

    toGo(r);
    throttle(r, ana, SAFE);
    until(r, () => (publicStateOf(r).cars[0]?.lap ?? 0) >= 1);
    expect(abortRace(r)).toEqual({
      type: SUPERAUTORAMA_EVENTS.raceAborted,
      payload: { raceId: 2 },
    });
    expect(publicStateOf(r)).toMatchObject({ phase: 'lobby', results: null, bestLaps: [] });
  });

  it('is refused in the lobby and the results', () => {
    const r = race({}, [ana]);
    expect(abortRace(r)).toHaveProperty('refused');
    toGo(r);
    throttle(r, ana, SAFE);
    until(r, () => r.phase === 'results');
    expect(abortRace(r)).toHaveProperty('refused');
  });
});

describe('room leaderboard', () => {
  it('keeps the best lap per player across races, fastest first, without the name of whoever left', () => {
    const r = race({ finish: 'all' });
    toGo(r);
    throttle(r, ana, 3);
    throttle(r, bia, SLOWER);
    until(r, () => r.phase === 'results');
    let board = publicStateOf(r).bestLaps;
    expect(board.map((entry) => entry.nickname)).toEqual(['Bia', 'Ana']);
    const biaBest = board[0]?.lapMs ?? Number.NaN;

    steps(r, RESULTS_TICKS);
    toGo(r);
    throttle(r, ana, SAFE);
    throttle(r, bia, 3);
    until(r, () => r.phase === 'results');
    board = publicStateOf(r).bestLaps;
    expect(board.map((entry) => [entry.nickname, entry.lane])).toEqual([
      ['Ana', 0],
      ['Bia', 1],
    ]);
    // A slower lap does not replace Bia's best.
    expect(board[1]?.lapMs).toBe(biaBest);
    expect(board[0]?.lapMs ?? Number.NaN).toBeLessThan(biaBest);

    removeParticipant(r, 'p-ana');
    board = publicStateOf(r).bestLaps;
    expect(board[0]).toMatchObject({ participantId: '', nickname: '', lane: 0 });
    expect(JSON.stringify(publicStateOf(r))).not.toMatch(/p-ana|Ana/);
  });
});

describe('power-ups', () => {
  const carOf = (target: Race, who: { participantId: string }) => {
    const car = target.cars.find((candidate) => candidate.participantId === who.participantId);
    if (!car) throw new Error(`no car for ${who.participantId}`);
    return car;
  };
  const use = (target: Race, who: { participantId: string }) =>
    usePowerUp(target, who.participantId);

  /** Ana ahead at SAFE, Bia behind at SLOWER, both well into the first lap. */
  function ahead(settings: Partial<RaceSettings> = {}): Race {
    const r = race({ powerUps: true, laps: 3, ...settings });
    toGo(r);
    throttle(r, ana, SAFE);
    throttle(r, bia, SLOWER);
    steps(r, 120);
    expect(carOf(r, ana).physics.s).toBeGreaterThan(carOf(r, bia).physics.s);
    return r;
  }

  it('gives a car holding none a power-up for each lap but the last, and drops it at the finish', () => {
    const r = race({ powerUps: true, laps: 3 }, [ana]);
    toGo(r);
    throttle(r, ana, SAFE);
    const firstLap = until(r, () => carOf(r, ana).bestLapTicks !== null);
    const [awarded] = ofType(firstLap, SUPERAUTORAMA_EVENTS.powerUpAwarded);
    // Alone in the race it is the leader: never a banana.
    expect(awarded?.payload).toMatchObject({ raceId: 1, participantId: 'p-ana', lane: 0 });
    expect(['shield', 'boost']).toContain(awarded?.payload.powerUp);
    expect(publicStateOf(r).cars[0]?.powerUp).toBe(awarded?.payload.powerUp);
    expect(privateStateOf(r, 'p-ana')?.powerUp).toBe(awarded?.payload.powerUp);

    // Still holding it: the second lap gives nothing, and the last lap never does.
    const rest = until(r, () => r.phase === 'results');
    expect(ofType(rest, SUPERAUTORAMA_EVENTS.powerUpAwarded)).toEqual([]);
    expect(publicStateOf(r).cars[0]?.powerUp).toBeNull();
  });

  it('gives nothing in a room without power-ups, and refuses the command there', () => {
    const r = race({ laps: 3 }, [ana]);
    toGo(r);
    throttle(r, ana, SAFE);
    const events = until(r, () => r.phase === 'results');
    expect(ofType(events, SUPERAUTORAMA_EVENTS.powerUpAwarded)).toEqual([]);
    expect(use(r, ana)).toHaveProperty('refused');
  });

  it('refuses outside the race, without a power-up and while off the track', () => {
    const r = race({ powerUps: true, laps: 3 });
    expect(use(r, ana)).toHaveProperty('refused');
    startRace(r);
    carOf(r, ana).powerUps.held = 'shield';
    expect(use(r, ana)).toHaveProperty('refused');
    steps(r, COUNTDOWN_TICKS);
    expect(use(r, bia)).toHaveProperty('refused');
    expect(use(r, cai)).toHaveProperty('refused');
    throttle(r, ana, THROTTLE_MAX);
    until(r, () => carOf(r, ana).status === 'off');
    expect(use(r, ana)).toHaveProperty('refused');
    expect(carOf(r, ana).powerUps.held).toBe('shield');
  });

  it('a shield runs for its time', () => {
    const r = ahead();
    carOf(r, ana).powerUps.held = 'shield';
    expect(use(r, ana)).toEqual({
      type: SUPERAUTORAMA_EVENTS.powerUpUsed,
      payload: { raceId: 1, participantId: 'p-ana', lane: 0, powerUp: 'shield', targetLane: null },
    });
    expect(publicStateOf(r).cars[0]).toMatchObject({ powerUp: null, shieldTicks: SHIELD_TICKS });
    steps(r, 60);
    expect(privateStateOf(r, 'p-ana')?.shieldTicks).toBe(SHIELD_TICKS - 60);
  });

  it('a banana lands ahead of the car in front and deslots it when passed too fast', () => {
    const r = ahead();
    carOf(r, bia).powerUps.held = 'banana';
    const target = carOf(r, ana).physics.s;
    expect(use(r, bia)).toMatchObject({ payload: { powerUp: 'banana', targetLane: 0 } });
    expect(r.bananas).toEqual([{ lane: 0, s: target + BANANA_LEAD }]);
    expect(publicStateOf(r).bananas).toEqual([
      { lane: 0, s: Math.round((target + BANANA_LEAD) * WIRE_SCALE) },
    ]);

    const events = until(r, () => r.bananas.length === 0);
    expect(ofType(events, SUPERAUTORAMA_EVENTS.bananaResolved).map((e) => e.payload)).toEqual([
      { raceId: 1, lane: 0, outcome: 'hit' },
    ]);
    expect(ofType(events, SUPERAUTORAMA_EVENTS.carDeslotted).map((e) => e.payload)).toEqual([
      expect.objectContaining({ participantId: 'p-ana', cause: 'banana' }),
    ]);
    expect(privateStateOf(r, 'p-ana')).toMatchObject({ status: 'off', offCause: 'banana' });
    // Bia's own lane was never touched.
    expect(carOf(r, bia).status).toBe('run');
  });

  it('a car that lifts eases over a banana', () => {
    const r = ahead();
    carOf(r, bia).powerUps.held = 'banana';
    use(r, bia);
    // Level 12 is 225 px/s, below the safe speed; coasting there takes far less than the banana's lead.
    throttle(r, ana, 12);
    const events = until(r, () => r.bananas.length === 0);
    expect(ofType(events, SUPERAUTORAMA_EVENTS.bananaResolved)[0]?.payload.outcome).toBe('eased');
    expect(ofType(events, SUPERAUTORAMA_EVENTS.carDeslotted)).toEqual([]);
  });

  it('a shield takes a banana and ends', () => {
    const r = ahead();
    carOf(r, ana).powerUps.held = 'shield';
    use(r, ana);
    carOf(r, bia).powerUps.held = 'banana';
    use(r, bia);
    const events = until(r, () => r.bananas.length === 0);
    expect(ofType(events, SUPERAUTORAMA_EVENTS.bananaResolved)[0]?.payload.outcome).toBe('blocked');
    expect(ofType(events, SUPERAUTORAMA_EVENTS.carDeslotted)).toEqual([]);
    expect(carOf(r, ana).powerUps.shieldTicks).toBe(0);
  });

  it('refuses a banana with no car ahead still racing, and the car keeps it', () => {
    const r = ahead();
    carOf(r, ana).powerUps.held = 'banana';
    expect(use(r, ana)).toHaveProperty('refused');
    expect(carOf(r, ana).powerUps.held).toBe('banana');
    expect(r.bananas).toEqual([]);
  });

  it('gives cars level on track the same position and throws at either one, never by lane', () => {
    const lanes = new Set<number | null>();
    for (let seed = 0; seed < 20; seed += 1) {
      const r = race({ powerUps: true, laps: 3 }, [ana, bia, cai]);
      Object.assign(r.rng, createRng(seed));
      toGo(r);
      throttle(r, ana, SAFE);
      throttle(r, bia, SAFE);
      throttle(r, cai, SLOWER);
      steps(r, 120);
      expect(publicStateOf(r).cars.map((car) => car.position)).toEqual([1, 1, 3]);
      expect(privateStateOf(r, 'p-bia')?.position).toBe(1);
      // Tied for the lead, Bia has nobody strictly ahead to throw at.
      carOf(r, bia).powerUps.held = 'banana';
      expect(use(r, bia)).toHaveProperty('refused');
      carOf(r, cai).powerUps.held = 'banana';
      const used = use(r, cai);
      if ('refused' in used) throw new Error(used.refused);
      lanes.add((used.payload as { targetLane: number | null }).targetLane);
    }
    expect([...lanes].sort()).toEqual([0, 1]);
  });

  it('a boost keeps the car in the slot at any speed for its time, with no warning tell', () => {
    const r = race({ powerUps: true, laps: 3 }, [ana]);
    toGo(r);
    carOf(r, ana).powerUps.held = 'boost';
    use(r, ana);
    throttle(r, ana, THROTTLE_MAX);
    const boosted = steps(r, BOOST_TICKS - 1);
    expect(ofType(boosted, SUPERAUTORAMA_EVENTS.carDeslotted)).toEqual([]);
    expect(publicStateOf(r).cars[0]).toMatchObject({ status: 'run', warn: false });
    // Full throttle on this circle flies off as soon as the boost is over.
    const after = steps(r, 2);
    expect(ofType(after, SUPERAUTORAMA_EVENTS.carDeslotted)[0]?.payload.cause).toBe('curve');
  });

  it('clears bananas and power-ups when the race is aborted', () => {
    const r = ahead();
    carOf(r, bia).powerUps.held = 'banana';
    use(r, bia);
    carOf(r, ana).powerUps.held = 'boost';
    abortRace(r);
    expect(publicStateOf(r).bananas).toEqual([]);
    startRace(r);
    expect(publicStateOf(r).cars.map((car) => car.powerUp)).toEqual([null, null]);
  });
});
