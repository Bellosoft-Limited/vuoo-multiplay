// The cup (GDD §14) through the race state machine: rounds on their tracks, points, standings, the podium and End cup.
import { describe, expect, it } from 'vitest';

import { SUPERAUTORAMA_EVENTS } from '../contracts.js';
import {
  abortRace,
  connectParticipant,
  COUNTDOWN_TICKS,
  createCupRace,
  createRace,
  endCup,
  PODIUM_TICKS,
  privateStateOf,
  publicStateOf,
  removeParticipant,
  RESULTS_TICKS,
  setThrottle,
  startRace,
  stepRace,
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

const SMALL = circle(300);
const LARGE = circle(360);
// Safe on both circles at difficulty 2 (see race.test.ts); the slower car always loses.
const FAST = 20;
const SLOW = 16;

const ana = { participantId: 'p-ana', nickname: 'Ana' };
const bia = { participantId: 'p-bia', nickname: 'Bia' };
const cai = { participantId: 'p-cai', nickname: 'Cai' };

const SETTINGS: RaceSettings = {
  lanes: 5,
  laps: 1,
  difficulty: 2,
  deslotPenaltyMs: 1000,
  finish: 'first',
  graceMs: 2000,
  throttleMode: 'analog',
  powerUps: false,
  mode: 'laps',
};

function cup(tracks = [SMALL, LARGE], players = [ana, bia]): Race {
  const created = createCupRace(SETTINGS, tracks);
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

/** Races one round to its results: `winner` at FAST, everyone else at SLOW. */
function raceRound(target: Race, winner: { participantId: string }): RaceEvent[] {
  const events: RaceEvent[] = [];
  const started = startRace(target);
  expect(started).toMatchObject({ type: SUPERAUTORAMA_EVENTS.raceStarted });
  events.push(started as RaceEvent);
  events.push(...steps(target, COUNTDOWN_TICKS));
  for (const car of target.cars) {
    setThrottle(
      target,
      car.participantId,
      car.participantId === winner.participantId ? FAST : SLOW,
      ++seq,
    );
  }
  events.push(...until(target, () => target.phase === 'results'));
  return events;
}

const standingsOf = (target: Race) =>
  publicStateOf(target).cup?.standings.map((line) => [line.nickname, line.position, line.points]);

describe('cup rounds', () => {
  it('starts at round 1 on the first track with every seated player on 0 points', () => {
    const r = cup();
    expect(r.track).toBe(SMALL);
    expect(publicStateOf(r).cup).toEqual({
      cupId: 1,
      round: 0,
      rounds: 2,
      done: 0,
      podiumEndTick: null,
      standings: [
        { participantId: 'p-ana', nickname: 'Ana', lane: 0, position: 1, points: 0, rounds: [] },
        { participantId: 'p-bia', nickname: 'Bia', lane: 1, position: 1, points: 0, rounds: [] },
      ],
    });
    expect(privateStateOf(r, 'p-bia')?.cup).toEqual({
      round: 0,
      rounds: 2,
      position: 1,
      points: 0,
    });
  });

  it('a room without a cup has none in its state', () => {
    const r = createRace(SETTINGS, SMALL);
    connectParticipant(r, ana);
    expect(publicStateOf(r).cup).toBeNull();
    expect(privateStateOf(r, 'p-ana')?.cup).toBeNull();
    expect(endCup(r)).toHaveProperty('refused');
  });

  it('scores a round by position, then moves on to the next round and its track', () => {
    const r = cup();
    const events = raceRound(r, bia);
    expect(events[0]).toMatchObject({ payload: { round: 0 } });
    const [finished] = events.filter((event) => event.type === SUPERAUTORAMA_EVENTS.raceFinished);
    expect(finished?.payload).toMatchObject({
      results: [
        { participantId: 'p-bia', position: 1, points: 10 },
        { participantId: 'p-ana', position: 2, points: 8 },
      ],
    });
    expect(publicStateOf(r).results?.map((row) => row.points)).toEqual([10, 8]);
    expect(privateStateOf(r, 'p-ana')?.result).toMatchObject({ position: 2, points: 8 });
    // The round being shown stays the one just raced until the results end.
    expect(publicStateOf(r).cup).toMatchObject({ round: 0, done: 1 });
    expect(standingsOf(r)).toEqual([
      ['Bia', 1, 10],
      ['Ana', 2, 8],
    ]);

    steps(r, RESULTS_TICKS);
    expect(r.phase).toBe('lobby');
    expect(r.track).toBe(LARGE);
    expect(publicStateOf(r).cup).toMatchObject({ round: 1, done: 1 });
    expect(privateStateOf(r, 'p-ana')?.cup).toEqual({
      round: 1,
      rounds: 2,
      position: 2,
      points: 8,
    });
    const second = raceRound(r, ana);
    expect(second[0]).toMatchObject({ payload: { round: 1 } });
    // 18 each, one win each, one second each: level on everything, so they share the lead.
    expect(standingsOf(r)).toEqual([
      ['Ana', 1, 18],
      ['Bia', 1, 18],
    ]);
  });

  it('keeps a leaderboard per track and shows the one of the current round', () => {
    const r = cup();
    raceRound(r, ana);
    // With `first`, only the winner completes a lap.
    expect(publicStateOf(r).bestLaps.map((entry) => entry.nickname)).toEqual(['Ana']);
    steps(r, RESULTS_TICKS);
    expect(publicStateOf(r).bestLaps).toEqual([]);
  });

  it('abort reruns the same round without points', () => {
    const r = cup();
    startRace(r);
    steps(r, COUNTDOWN_TICKS + 30);
    expect(abortRace(r)).toMatchObject({ type: SUPERAUTORAMA_EVENTS.raceAborted });
    expect(publicStateOf(r).cup).toMatchObject({ round: 0, done: 0 });
    expect(standingsOf(r)).toEqual([
      ['Ana', 1, 0],
      ['Bia', 1, 0],
    ]);
    expect(r.track).toBe(SMALL);
  });
});

describe('cup podium', () => {
  it('after the last round shows the final standings, then starts a new cup on 0 points', () => {
    const r = cup();
    raceRound(r, ana);
    steps(r, RESULTS_TICKS);
    raceRound(r, ana);
    const events = steps(r, RESULTS_TICKS);
    expect(r.phase).toBe('podium');
    expect(events.filter((event) => event.type === SUPERAUTORAMA_EVENTS.cupFinished)).toEqual([
      {
        type: SUPERAUTORAMA_EVENTS.cupFinished,
        payload: {
          cupId: 1,
          rounds: 2,
          complete: true,
          standings: [
            { participantId: 'p-ana', lane: 0, position: 1, points: 20 },
            { participantId: 'p-bia', lane: 1, position: 2, points: 16 },
          ],
        },
      },
    ]);
    const podium = publicStateOf(r);
    expect(podium.cars).toEqual([]);
    expect(podium.cup).toMatchObject({ done: 2, podiumEndTick: r.tick + PODIUM_TICKS });
    expect(podium.cup?.standings[0]).toMatchObject({ nickname: 'Ana', rounds: [10, 10] });
    expect(privateStateOf(r, 'p-bia')).toMatchObject({
      phase: 'podium',
      cup: { position: 2, points: 16 },
    });
    expect(startRace(r)).toHaveProperty('refused');
    expect(endCup(r)).toHaveProperty('refused');

    steps(r, PODIUM_TICKS);
    expect(r.phase).toBe('lobby');
    expect(r.track).toBe(SMALL);
    expect(publicStateOf(r).cup).toMatchObject({ cupId: 2, round: 0, done: 0 });
    expect(standingsOf(r)).toEqual([
      ['Ana', 1, 0],
      ['Bia', 1, 0],
    ]);
  });
});

describe('end cup', () => {
  it('in the first round aborts it and goes to the podium with everyone on 0', () => {
    const r = cup();
    startRace(r);
    steps(r, 10);
    const outcome = endCup(r);
    if ('refused' in outcome) throw new Error(outcome.refused);
    expect(outcome.map((event) => event.type)).toEqual([
      SUPERAUTORAMA_EVENTS.raceAborted,
      SUPERAUTORAMA_EVENTS.cupFinished,
    ]);
    expect(outcome[1]?.payload).toMatchObject({ rounds: 0, complete: false });
    expect(r.phase).toBe('podium');
    expect(standingsOf(r)).toEqual([
      ['Ana', 1, 0],
      ['Bia', 1, 0],
    ]);
    steps(r, PODIUM_TICKS);
    expect(r.phase).toBe('lobby');
    expect(publicStateOf(r).cup).toMatchObject({ cupId: 2, round: 0, done: 0 });
  });

  it('works from the lobby of the first round too', () => {
    const r = cup();
    expect(endCup(r)).not.toHaveProperty('refused');
    expect(r.phase).toBe('podium');
  });

  it('from the lobby goes to the podium with the standings so far', () => {
    const r = cup([SMALL, LARGE, SMALL]);
    raceRound(r, bia);
    steps(r, RESULTS_TICKS);
    const outcome = endCup(r);
    expect(outcome).toEqual([
      expect.objectContaining({
        type: SUPERAUTORAMA_EVENTS.cupFinished,
        payload: expect.objectContaining({ rounds: 1, complete: false }) as unknown,
      }),
    ]);
    expect(r.phase).toBe('podium');
    expect(standingsOf(r)).toEqual([
      ['Bia', 1, 10],
      ['Ana', 2, 8],
    ]);
  });

  it('during a round aborts it without points first', () => {
    const r = cup([SMALL, LARGE, SMALL]);
    raceRound(r, bia);
    steps(r, RESULTS_TICKS);
    startRace(r);
    steps(r, COUNTDOWN_TICKS + 10);
    const outcome = endCup(r);
    expect(Array.isArray(outcome) && outcome.map((event) => event.type)).toEqual([
      SUPERAUTORAMA_EVENTS.raceAborted,
      SUPERAUTORAMA_EVENTS.cupFinished,
    ]);
    expect(publicStateOf(r).cup).toMatchObject({ done: 1 });
  });

  it('from the results keeps the round just scored', () => {
    const r = cup([SMALL, LARGE, SMALL]);
    raceRound(r, ana);
    expect(endCup(r)).toEqual([
      expect.objectContaining({ type: SUPERAUTORAMA_EVENTS.cupFinished }),
    ]);
    expect(standingsOf(r)).toEqual([
      ['Ana', 1, 10],
      ['Bia', 2, 8],
    ]);
  });
});

describe('cup players', () => {
  it('a player who joins between rounds starts on 0 and races from the next round', () => {
    const r = cup([SMALL, LARGE, SMALL]);
    raceRound(r, ana);
    connectParticipant(r, cai);
    expect(publicStateOf(r).cup?.standings.find((line) => line.nickname === 'Cai')).toMatchObject({
      points: 0,
      rounds: [null],
    });
    steps(r, RESULTS_TICKS);
    raceRound(r, cai);
    expect(publicStateOf(r).cup?.standings.find((line) => line.nickname === 'Cai')).toMatchObject({
      points: 10,
      rounds: [null, 10],
    });
  });

  it('a player who leaves keeps their points under their colour; one without points is dropped', () => {
    const r = cup([SMALL, LARGE, SMALL], [ana, bia, cai]);
    raceRound(r, ana);
    steps(r, RESULTS_TICKS);
    removeParticipant(r, 'p-ana');
    const lines = publicStateOf(r).cup?.standings ?? [];
    expect(lines[0]).toEqual({
      participantId: '',
      nickname: '',
      lane: 0,
      position: 1,
      points: 10,
      rounds: [10],
    });
    expect(JSON.stringify(publicStateOf(r))).not.toMatch(/p-ana|Ana/);

    connectParticipant(r, { participantId: 'p-dan', nickname: 'Dan' });
    removeParticipant(r, 'p-dan');
    expect(publicStateOf(r).cup?.standings.map((line) => line.nickname)).not.toContain('Dan');
  });

  it('a player without points who leaves while the results are up is dropped at once', () => {
    const r = cup([SMALL, LARGE, SMALL], [ana, bia, cai]);
    raceRound(r, ana);
    connectParticipant(r, { participantId: 'p-dan', nickname: 'Dan' });
    removeParticipant(r, 'p-dan');
    expect(publicStateOf(r).cup?.standings.map((line) => line.nickname)).toEqual([
      'Ana',
      'Bia',
      'Cai',
    ]);
  });

  it('a player who leaves during a round scores 0 for it', () => {
    const r = cup([SMALL, LARGE, SMALL], [ana, bia]);
    startRace(r);
    steps(r, COUNTDOWN_TICKS);
    setThrottle(r, 'p-bia', SLOW, ++seq);
    removeParticipant(r, 'p-ana');
    until(r, () => r.phase === 'results');
    expect(publicStateOf(r).results?.map((row) => [row.lane, row.points])).toEqual([
      [1, 10],
      [0, 0],
    ]);
    // Ana left without points: her line is gone.
    expect(standingsOf(r)).toEqual([['Bia', 1, 10]]);
  });
});
