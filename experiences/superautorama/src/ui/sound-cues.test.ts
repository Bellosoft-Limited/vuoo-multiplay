import { describe, expect, it } from 'vitest';

import { SUPERAUTORAMA_EVENTS, THROTTLE_MAX, type SuperautoramaPublicState } from '../contracts.js';
import { V_MAX } from '../rules/physics.js';
import type { FrameCar } from './display-model.js';
import {
  createSoundDirector,
  ENGINE_IDLE_HZ,
  ENGINE_SPAN_HZ,
  engineVoices,
  musicFor,
} from './sound-cues.js';

const event = (type: string, payload: unknown) => ({ type, eventId: 'e', payload });
const state = (laps: number) => ({ laps }) as SuperautoramaPublicState;
const lap = (lapNumber: number, raceId = 1, participantId = 'p-ana') =>
  event(SUPERAUTORAMA_EVENTS.lapCompleted, {
    raceId,
    participantId,
    lane: 0,
    lap: lapNumber,
    lapMs: 9000,
  });

function frameCar(overrides: Partial<FrameCar>): FrameCar {
  return {
    lane: 0,
    participantId: 'p-ana',
    s: 0,
    v: 0,
    lap: 0,
    position: 1,
    status: 'run',
    warn: false,
    throttle: 0,
    offElapsedMs: null,
    offSpeed: 0,
    penaltyLeftMs: 0,
    ...overrides,
  };
}

describe('sound director: events', () => {
  it('chimes a lap, rings the final lap once per race (for the leader), and plays the finish', () => {
    const director = createSoundDirector();
    expect(director.event(lap(1), state(3))).toEqual(['lap']);
    expect(director.event(lap(2), state(3))).toEqual(['finalLap']);
    expect(director.event(lap(2, 1, 'p-bia'), state(3))).toEqual(['lap']);
    expect(director.event(lap(3), state(3))).toEqual(['finish']);
    expect(director.event(lap(2, 2), state(3))).toEqual(['finalLap']);
  });

  it('has no final-lap bell in a one-lap race, and a plain chime when the laps are unknown', () => {
    const director = createSoundDirector();
    expect(director.event(lap(1), state(1))).toEqual(['finish']);
    expect(director.event(lap(1), null)).toEqual(['lap']);
  });

  it('maps crashes, bananas and power-ups to their effects', () => {
    const director = createSoundDirector();
    const base = { raceId: 1, participantId: 'p-ana', lane: 0 };
    expect(
      director.event(
        event(SUPERAUTORAMA_EVENTS.carDeslotted, { ...base, lap: 0, s: 10, cause: 'curve' }),
        null,
      ),
    ).toEqual(['deslot']);
    expect(
      director.event(
        event(SUPERAUTORAMA_EVENTS.carEliminated, { ...base, lap: 1, position: 3 }),
        null,
      ),
    ).toEqual(['eliminated']);
    expect(director.event(event(SUPERAUTORAMA_EVENTS.carEliminated, {}), null)).toEqual([]);
    const banana = (outcome: string) =>
      director.event(
        event(SUPERAUTORAMA_EVENTS.bananaResolved, { raceId: 1, lane: 0, outcome }),
        null,
      );
    expect(banana('hit')).toEqual(['bananaSlip']);
    expect(banana('blocked')).toEqual(['shieldBlock']);
    expect(banana('eased')).toEqual([]);
    expect(
      director.event(
        event(SUPERAUTORAMA_EVENTS.powerUpAwarded, { ...base, powerUp: 'boost' }),
        null,
      ),
    ).toEqual(['pickup']);
    const used = (powerUp: string, targetLane: number | null) =>
      director.event(
        event(SUPERAUTORAMA_EVENTS.powerUpUsed, { ...base, powerUp, targetLane }),
        null,
      );
    expect(used('shield', null)).toEqual(['shield']);
    expect(used('boost', null)).toEqual(['boost']);
    expect(used('banana', 1)).toEqual(['bananaThrow']);
  });

  it('marks the end of a race, an abort and a cup', () => {
    const director = createSoundDirector();
    expect(director.event(event(SUPERAUTORAMA_EVENTS.raceFinished, {}), null)).toEqual(['raceEnd']);
    expect(director.event(event(SUPERAUTORAMA_EVENTS.raceAborted, {}), null)).toEqual(['abort']);
    expect(director.event(event(SUPERAUTORAMA_EVENTS.cupFinished, {}), null)).toEqual([
      'cupFanfare',
    ]);
  });

  it('stays quiet for unknown events and malformed payloads', () => {
    const director = createSoundDirector();
    expect(director.event(event('superautorama.something.else', {}), null)).toEqual([]);
    expect(
      director.event(event(SUPERAUTORAMA_EVENTS.lapCompleted, { lap: 'x' }), state(3)),
    ).toEqual([]);
    expect(director.event(event(SUPERAUTORAMA_EVENTS.powerUpUsed, null), null)).toEqual([]);
  });
});

describe('sound director: countdown lights', () => {
  it('beeps for each red light and once for green', () => {
    const director = createSoundDirector();
    expect(director.lights(null)).toEqual([]);
    expect(director.lights({ red: 0, green: false })).toEqual([]);
    expect(director.lights({ red: 1, green: false })).toEqual(['countdown']);
    expect(director.lights({ red: 1, green: false })).toEqual([]);
    expect(director.lights({ red: 2, green: false })).toEqual(['countdown']);
    expect(director.lights({ red: 3, green: false })).toEqual(['countdown']);
    expect(director.lights({ red: 3, green: true })).toEqual(['go']);
    expect(director.lights({ red: 3, green: true })).toEqual([]);
    expect(director.lights(null)).toEqual([]);
    expect(director.lights({ red: 1, green: false })).toEqual(['countdown']);
  });

  it('does not beep for lights already on when the Display starts mid-countdown', () => {
    const director = createSoundDirector();
    expect(director.lights({ red: 2, green: false })).toEqual([]);
    expect(director.lights({ red: 3, green: false })).toEqual(['countdown']);
    const late = createSoundDirector();
    expect(late.lights({ red: 3, green: true })).toEqual([]);
  });
});

describe('engine voices', () => {
  it('are heard only on the grid and in the race', () => {
    const cars = [frameCar({ v: 300 })];
    expect(engineVoices('lobby', cars)).toEqual([]);
    expect(engineVoices('results', cars)).toEqual([]);
    expect(engineVoices(undefined, cars)).toEqual([]);
    expect(engineVoices('countdown', cars)).toHaveLength(1);
    expect(engineVoices('racing', cars)).toHaveLength(1);
  });

  it('rise in pitch with speed and in volume with the throttle; a car off the slot or out is silent', () => {
    const [idle, flat, revving, coasting] = engineVoices('racing', [
      frameCar({ lane: 0 }),
      frameCar({ lane: 1, v: V_MAX, throttle: THROTTLE_MAX }),
      frameCar({ lane: 2, throttle: THROTTLE_MAX }),
      frameCar({ lane: 3, v: V_MAX / 2, throttle: THROTTLE_MAX, status: 'fin' }),
      frameCar({ lane: 4, v: 200, status: 'off' }),
      frameCar({ lane: 4, status: 'dnf' }),
    ]);
    expect(idle).toEqual({
      lane: 0,
      frequency: ENGINE_IDLE_HZ,
      gain: expect.any(Number) as number,
    });
    expect(flat?.frequency).toBeGreaterThan(ENGINE_IDLE_HZ + ENGINE_SPAN_HZ);
    expect(flat?.gain).toBe(1);
    expect(revving?.frequency).toBeGreaterThan(ENGINE_IDLE_HZ);
    expect(revving?.gain).toBeGreaterThan(idle?.gain ?? 1);
    // Past the line the throttle no longer counts.
    expect(coasting?.frequency).toBe(ENGINE_IDLE_HZ + ENGINE_SPAN_HZ / 2);
    expect(engineVoices('racing', [frameCar({ status: 'off', v: 200 })])).toEqual([]);
  });
});

describe('music', () => {
  it('plays in the lobby and the race, and stops for the countdown and the ceremonies', () => {
    expect(musicFor('lobby')).toBe('lobby');
    expect(musicFor('racing')).toBe('race');
    expect(musicFor('countdown')).toBe('none');
    expect(musicFor('results')).toBe('none');
    expect(musicFor('podium')).toBe('none');
  });
});
