// The elimination mode (GDD §15) through the race state machine: the last car across the line on each lap is out,
// until one car is left; the order the cars went out ranks them, in a single race and in a cup round.
import { describe, expect, it } from 'vitest';

import { SUPERAUTORAMA_EVENTS } from '../contracts.js';
import {
  connectParticipant,
  COUNTDOWN_TICKS,
  createCupRace,
  createRace,
  DISCONNECT_GRACE_TICKS,
  disconnectParticipant,
  privateStateOf,
  publicStateOf,
  removeParticipant,
  setThrottle,
  startRace,
  stepRace,
  usePowerUp,
  type Race,
  type RaceEvent,
  type RaceSettings,
} from './race.js';
import { buildTrack, type TrackGeometry } from './track.js';

function circle(radius: number): TrackGeometry {
  const points: [number, number][] = [];
  for (let i = 0; i < 24; i += 1) {
    const angle = (i / 24) * 2 * Math.PI;
    points.push([800 + radius * Math.cos(angle), 450 + radius * Math.sin(angle)]);
  }
  return buildTrack({ points }, 5);
}

// Safe on the radius-300 circle at difficulty 2 (see race.test.ts): a faster level always gets round first.
const TRACK = circle(300);
const FAST = 20;
const MID = 18;
const SLOW = 16;

const ana = { participantId: 'p-ana', nickname: 'Ana' };
const bia = { participantId: 'p-bia', nickname: 'Bia' };
const cai = { participantId: 'p-cai', nickname: 'Cai' };
const dan = { participantId: 'p-dan', nickname: 'Dan' };

const SETTINGS: RaceSettings = {
  lanes: 5,
  // Ignored in an elimination race: it lasts one lap less than the cars on the grid.
  laps: 7,
  difficulty: 2,
  deslotPenaltyMs: 1000,
  // Ignored too: the race ends when one car is left.
  finish: 'all',
  graceMs: 2000,
  throttleMode: 'analog',
  powerUps: false,
  mode: 'elimination',
};

function race(players = [ana, bia, cai], settings: Partial<RaceSettings> = {}): Race {
  const created = createRace({ ...SETTINGS, ...settings }, TRACK);
  for (const player of players) connectParticipant(created, player);
  return created;
}

function steps(target: Race, count: number): RaceEvent[] {
  const events: RaceEvent[] = [];
  for (let i = 0; i < count; i += 1) events.push(...stepRace(target));
  return events;
}

function until(target: Race, done: () => boolean): RaceEvent[] {
  const events: RaceEvent[] = [];
  for (let i = 0; i < 60 * 60 && !done(); i += 1) events.push(...stepRace(target));
  expect(done()).toBe(true);
  return events;
}

let seq = 0;
const throttle = (target: Race, who: { participantId: string }, level: number) =>
  setThrottle(target, who.participantId, level, ++seq);

function toGo(target: Race): void {
  expect(startRace(target)).toMatchObject({ type: SUPERAUTORAMA_EVENTS.raceStarted });
  steps(target, COUNTDOWN_TICKS);
  expect(target.phase).toBe('racing');
}

const ofType = <T extends RaceEvent['type']>(events: RaceEvent[], type: T) =>
  events.filter((event): event is Extract<RaceEvent, { type: T }> => event.type === type);

const carOf = (target: Race, who: { participantId: string }) => {
  const car = target.cars.find((candidate) => candidate.participantId === who.participantId);
  if (!car) throw new Error(`no car for ${who.participantId}`);
  return car;
};

describe('elimination race', () => {
  it('lasts one lap less than the cars on the grid, in the lobby and in the race', () => {
    const r = race([ana, bia, cai, dan]);
    expect(publicStateOf(r).laps).toBe(3);
    expect(privateStateOf(r, 'p-ana')?.laps).toBe(3);
    toGo(r);
    expect(publicStateOf(r).laps).toBe(3);
  });

  it('puts out the last car across the line on each lap until one is left, who wins', () => {
    const r = race();
    toGo(r);
    throttle(r, ana, FAST);
    throttle(r, bia, MID);
    throttle(r, cai, SLOW);

    let events = until(r, () => carOf(r, cai).status === 'out');
    expect(
      ofType(events, SUPERAUTORAMA_EVENTS.carEliminated).map((event) => event.payload),
    ).toEqual([{ raceId: 1, participantId: 'p-cai', lane: 2, lap: 1, position: 3 }]);
    expect(r.phase).toBe('racing');
    let state = publicStateOf(r);
    expect(state.cars.map((car) => [car.lane, car.position, car.status])).toEqual([
      [0, 1, 'run'],
      [1, 2, 'run'],
      [2, 3, 'out'],
    ]);
    expect(state.cars[2]?.outTick).toBe(r.tick);
    expect(state.cars[0]?.outTick).toBeNull();
    expect(privateStateOf(r, 'p-cai')).toMatchObject({ status: 'out', outLap: 1, position: 3 });

    events = until(r, () => r.phase === 'results');
    expect(
      ofType(events, SUPERAUTORAMA_EVENTS.carEliminated).map((event) => event.payload),
    ).toEqual([{ raceId: 1, participantId: 'p-bia', lane: 1, lap: 2, position: 2 }]);
    const [finished] = ofType(events, SUPERAUTORAMA_EVENTS.raceFinished);
    expect(
      finished?.payload.results.map((row) => [
        row.participantId,
        row.position,
        row.raceMs !== null,
        row.outLap,
      ]),
    ).toEqual([
      ['p-ana', 1, true, null],
      ['p-bia', 2, false, 2],
      ['p-cai', 3, false, 1],
    ]);
    state = publicStateOf(r);
    expect(state.cars.map((car) => car.status)).toEqual(['fin', 'out', 'out']);
    expect(state.results?.map((row) => [row.nickname, row.outLap])).toEqual([
      ['Ana', null],
      ['Bia', 2],
      ['Cai', 1],
    ]);
    expect(privateStateOf(r, 'p-bia')).toMatchObject({
      status: 'out',
      outLap: 2,
      result: { position: 2, raceMs: null },
    });
  });

  it('of the cars that cross on the same step as the last ones, the one further back goes out', () => {
    const r = race();
    toGo(r);
    const length = TRACK.length;
    // Ana is already round; Bia and Cai reach the line together, Cai a little behind.
    for (const [who, s] of [
      [ana, length + 50],
      [bia, length - 1],
      [cai, length - 2],
    ] as const) {
      const car = carOf(r, who);
      car.physics.s = s;
      car.physics.v = 300;
      throttle(r, who, MID);
    }
    const events = steps(r, 1);
    expect(
      ofType(events, SUPERAUTORAMA_EVENTS.carEliminated).map(
        (event) => event.payload.participantId,
      ),
    ).toEqual(['p-cai']);
    expect(carOf(r, bia).status).toBe('run');
  });

  it('ignores the laps and the end rule of the room', () => {
    const r = race([ana, bia], { laps: 20, finish: 'all' });
    toGo(r);
    throttle(r, ana, FAST);
    throttle(r, bia, SLOW);
    until(r, () => r.phase === 'results');
    expect(r.results?.map((row) => [row.participantId, row.position])).toEqual([
      ['p-ana', 1],
      ['p-bia', 2],
    ]);
    expect(carOf(r, ana).physics.s).toBeLessThan(2 * TRACK.length);
  });

  it('a car that is out loses its power-up and cannot use one', () => {
    const r = race([ana, bia, cai], { powerUps: true });
    toGo(r);
    throttle(r, ana, FAST);
    throttle(r, bia, MID);
    throttle(r, cai, SLOW);
    until(r, () => carOf(r, cai).status === 'out');
    expect(carOf(r, cai).powerUps.held).toBeNull();
    expect(usePowerUp(r, 'p-cai')).toEqual({ refused: 'power-up while out' });
  });

  it('a player who leaves counts as gone: the race ends when one car is left', () => {
    const r = race();
    toGo(r);
    throttle(r, ana, FAST);
    throttle(r, bia, MID);
    removeParticipant(r, 'p-cai');
    const events = until(r, () => r.phase === 'results');
    // Lap 1 still puts out its last car: Bia, and Ana is the only one left.
    expect(
      ofType(events, SUPERAUTORAMA_EVENTS.carEliminated).map((event) => event.payload.lap),
    ).toEqual([1]);
    expect(r.results?.map((row) => [row.participantId, row.position, row.outLap])).toEqual([
      ['p-ana', 1, null],
      ['p-bia', 2, 1],
      ['p-cai', 3, null],
    ]);
  });

  it('when every other player leaves, the one left wins at once', () => {
    const r = race([ana, bia]);
    toGo(r);
    throttle(r, ana, FAST);
    steps(r, 30);
    removeParticipant(r, 'p-bia');
    const events = steps(r, 1);
    expect(r.phase).toBe('results');
    expect(ofType(events, SUPERAUTORAMA_EVENTS.carEliminated)).toEqual([]);
    expect(r.results?.[0]).toMatchObject({ participantId: 'p-ana', position: 1 });
    expect(r.results?.[0]?.raceTicks).toBeGreaterThan(0);
  });

  it('a car stopped by a lost connection goes out on the next lap', () => {
    const r = race([ana, bia]);
    toGo(r);
    throttle(r, ana, FAST);
    throttle(r, bia, FAST);
    steps(r, 30);
    disconnectParticipant(r, 'p-bia');
    until(r, () => r.phase === 'results');
    expect(r.results?.map((row) => [row.participantId, row.outLap])).toEqual([
      ['p-ana', null],
      ['p-bia', 1],
    ]);
    expect(r.tick).toBeLessThan(COUNTDOWN_TICKS + DISCONNECT_GRACE_TICKS * 2);
  });

  it('a lone car races one lap', () => {
    const r = race([ana]);
    expect(publicStateOf(r).laps).toBe(1);
    toGo(r);
    throttle(r, ana, FAST);
    const events = until(r, () => r.phase === 'results');
    expect(ofType(events, SUPERAUTORAMA_EVENTS.lapCompleted).map((e) => e.payload.lap)).toEqual([
      1,
    ]);
    expect(r.results?.[0]).toMatchObject({ position: 1, outLap: null });
  });

  it('a laps race has no car out and no out lap', () => {
    const r = race([ana, bia], { mode: 'laps', laps: 1, finish: 'all' });
    toGo(r);
    throttle(r, ana, FAST);
    throttle(r, bia, SLOW);
    const events = until(r, () => r.phase === 'results');
    expect(ofType(events, SUPERAUTORAMA_EVENTS.carEliminated)).toEqual([]);
    expect(r.results?.map((row) => row.outLap)).toEqual([null, null]);
    expect(publicStateOf(r).cars.map((car) => car.outTick)).toEqual([null, null]);
  });
});

describe('elimination cup', () => {
  it('scores a round by the order the cars went out', () => {
    const r = createCupRace(SETTINGS, [TRACK, circle(360)]);
    for (const player of [ana, bia, cai]) connectParticipant(r, player);
    toGo(r);
    throttle(r, ana, FAST);
    throttle(r, bia, MID);
    throttle(r, cai, SLOW);
    until(r, () => r.phase === 'results');
    expect(r.results?.map((row) => [row.participantId, row.position, row.points])).toEqual([
      ['p-ana', 1, 10],
      ['p-bia', 2, 8],
      ['p-cai', 3, 6],
    ]);
    expect(publicStateOf(r).cup?.standings.map((line) => [line.nickname, line.points])).toEqual([
      ['Ana', 10],
      ['Bia', 8],
      ['Cai', 6],
    ]);
  });
});
