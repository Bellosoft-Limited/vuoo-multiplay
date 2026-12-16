import { describe, expect, it } from 'vitest';

import {
  FIREWATER_EVENTS,
  PHASES,
  TICKS_PER_SECOND,
  type Element,
  type FirewaterPublicState,
} from '../contracts.js';
import { BUILT_IN_LEVELS } from '../rules/levels/index.js';
import { JUMP_SPEED, MAX_SPEED } from '../rules/physics.js';
import { builtInLevel, lobbyPublicState } from '../rules/test-support.js';
import { viewOf, type ViewCharacter, type ViewState } from './interpolation.js';
import { isRunning, strideAt } from './scene.js';
import {
  createSoundDirector,
  musicFor,
  TAKE_OFF_SPEED,
  TICK_FROM_S,
  type Cue,
} from './sound-cues.js';

/** Level 2, "Hold On": a hold button (device 0) and a lever (device 1). */
const LEVEL = 1;

const event = (type: string, payload: unknown) => ({ type, payload, eventId: 'e-1', sequence: 1 });

function lobby(): FirewaterPublicState {
  const level = builtInLevel(LEVEL);
  return lobbyPublicState({
    level,
    levelIndex: LEVEL,
    hearts: 3,
    timeLimitMs: 180_000,
  });
}

function playing(overrides: Partial<FirewaterPublicState> = {}): FirewaterPublicState {
  return { ...lobby(), phase: 'playing', attempt: 1, tick: 600, clockMs: 60_000, ...overrides };
}

/** A 3-2-1 that ends ("go") at `end`, drawn at `tick`. */
const countdown = (end: number, tick: number, attempt = 1) =>
  viewOf(playing({ phase: 'countdown', countdownEndTick: end, tick, attempt }));

/** Play drawn at `tick`, the latest "go" having been at `goTick`. */
const play = (goTick: number, tick: number, overrides: Partial<FirewaterPublicState> = {}) =>
  viewOf(playing({ tick, ...overrides }), goTick);

/** The cues of each frame for a fresh director, drawn 16 ms apart; the first frame is the baseline. */
function hear(...frames: ViewState[]): Cue[][] {
  const director = createSoundDirector(BUILT_IN_LEVELS);
  return frames.map((frame, index) => director.frame(frame, index * 16));
}

/** The cues of each `[frame, local time]` for a fresh director. */
function hearAt(...frames: (readonly [ViewState, number])[]): Cue[][] {
  const director = createSoundDirector(BUILT_IN_LEVELS);
  return frames.map(([frame, timeMs]) => director.frame(frame, timeMs));
}

/** `view` with the characters drawn moving as given (tiles/s; up is negative `vy`). */
function moving(
  view: ViewState,
  motion: Partial<Record<Element, Partial<ViewCharacter>>>,
): ViewState {
  const { fire, water } = view.characters;
  return {
    ...view,
    characters: { fire: { ...fire, ...motion.fire }, water: { ...water, ...motion.water } },
  };
}

/** Just after the `n`th footfall of the run bob. */
const footfall = (n: number) => (n * Math.PI * 1000) / 14 + 1;

describe('music', () => {
  it('plays the lobby loop while the players join and the level loop while they play, nothing else', () => {
    expect(Object.fromEntries(PHASES.map((phase) => [phase, musicFor(phase)]))).toEqual({
      lobby: 'lobby',
      countdown: 'none',
      playing: 'level',
      paused: 'none',
      cleared: 'none',
      failed: 'none',
      finished: 'none',
    });
    expect(musicFor(undefined)).toBe('none');
  });
});

describe('sound director: events', () => {
  it('chimes a gem in its element, opens a door, and sounds a death by what killed it', () => {
    const director = createSoundDirector(BUILT_IN_LEVELS);
    const gem = { gemIndex: 0, collected: 1, total: 2 };
    expect(
      director.event(event(FIREWATER_EVENTS.gemCollected, { element: 'fire', ...gem })),
    ).toEqual(['gemFire']);
    expect(
      director.event(event(FIREWATER_EVENTS.gemCollected, { element: 'water', ...gem })),
    ).toEqual(['gemWater']);
    expect(director.event(event(FIREWATER_EVENTS.doorOpened, { element: 'water' }))).toEqual([
      'doorOpen',
    ]);
    for (const [cause, cue] of [
      ['lava', 'deathLava'],
      ['water', 'deathWater'],
      ['acid', 'deathAcid'],
    ] as const) {
      expect(
        director.event(
          event(FIREWATER_EVENTS.playerDied, { element: 'fire', cause, heartsLeft: 2 }),
        ),
      ).toEqual([cue]);
    }
  });

  it('is silent for payloads it cannot read and for events heard from the frames instead', () => {
    const director = createSoundDirector(BUILT_IN_LEVELS);
    expect(
      director.event(event(FIREWATER_EVENTS.gemCollected, { element: 'fire', gemIndex: 'x' })),
    ).toEqual([]);
    expect(
      director.event(event(FIREWATER_EVENTS.playerDied, { element: 'fire', cause: 'mud' })),
    ).toEqual([]);
    expect(
      director.event(event(FIREWATER_EVENTS.levelStarted, { levelIndex: 1, attempt: 1 })),
    ).toEqual([]);
    expect(
      director.event(
        event(FIREWATER_EVENTS.levelCleared, {
          levelIndex: 1,
          timeMs: 1000,
          hearts: { fire: 3, water: 3 },
        }),
      ),
    ).toEqual([]);
  });
});

describe('sound director: frames', () => {
  const end = 600 + 3 * TICKS_PER_SECOND;

  it('beeps on each 3-2-1 digit as it is drawn, then plays "go" once while "Go!" shows', () => {
    expect(
      hear(
        viewOf(lobby()),
        countdown(end, 600),
        countdown(end, 630),
        countdown(end, 661),
        countdown(end, 721),
        play(end, end + 1),
        play(end, end + 10),
        play(end, end + 200),
      ),
    ).toEqual([[], ['countdown'], [], ['countdown'], ['countdown'], ['go'], [], []]);
  });

  it('opening mid-countdown or during "Go!" replays nothing already on screen', () => {
    expect(hear(countdown(end, 661), countdown(end, 700), countdown(end, 721))).toEqual([
      [],
      [],
      ['countdown'],
    ]);
    expect(hear(play(end, end + 5), play(end, end + 20))).toEqual([[], []]);
  });

  it('starts the beeps over for a restart and for the 3-2-1 that resumes a pause', () => {
    expect(hear(countdown(end, 600, 1), countdown(end + 500, 1100, 2))).toEqual([
      [],
      ['countdown'],
    ]);
    const resume = 3000;
    expect(
      hear(
        play(end, 2000),
        viewOf(playing({ phase: 'paused', tick: 2000 }), end),
        countdown(resume, resume - 3 * TICKS_PER_SECOND),
        play(resume, resume + 1),
      ),
    ).toEqual([[], [], ['countdown'], ['go']]);
  });

  it(`ticks on each second the timer shows from ${String(TICK_FROM_S)} down to 1`, () => {
    const at = (clockMs: number, phase: FirewaterPublicState['phase'] = 'playing') =>
      play(end, 5000, { clockMs, phase });
    expect(
      hear(
        at(12_000),
        at(11_000),
        at(10_500),
        at(10_000),
        at(9_990),
        at(9_000),
        at(1_000),
        at(400),
      ),
    ).toEqual([[], [], [], ['clockTick'], [], ['clockTick'], ['clockTick'], []]);
    // Not while paused, and not on the clock that a new attempt fills again.
    expect(hear(at(10_200), at(9_000, 'paused'))).toEqual([[], []]);
    expect(hear(at(9_500), play(end, 5000, { clockMs: 8_000, attempt: 2 }))).toEqual([[], []]);
  });

  it('chimes a respawn, but not the characters set up again by a restart', () => {
    const dead = playing().characters.water;
    const gone = { ...playing().characters, water: { ...dead, alive: false, respawnSteps: 30 } };
    expect(hear(play(end, 2000, { characters: gone }), play(end, 2090))).toEqual([[], ['respawn']]);
    expect(hear(play(end, 2000, { characters: gone }), play(end, 2090, { attempt: 2 }))).toEqual([
      [],
      [],
    ]);
  });

  it('sounds levers and hold buttons switching, within one attempt', () => {
    const devices = (button: boolean, lever: boolean, attempt = 1) =>
      play(end, 900, { devices: [button, lever], attempt });
    expect(
      hear(
        devices(false, false),
        devices(true, false),
        devices(true, true),
        devices(false, false),
        devices(false, false),
      ),
    ).toEqual([[], ['buttonDown'], ['leverOn'], ['buttonUp', 'leverOff'], []]);
    expect(hear(devices(true, true), devices(false, false, 2))).toEqual([[], []]);
  });

  it('plays the outcome once when the level ends, but not on a screen that opens on a summary', () => {
    const outcome = (phase: FirewaterPublicState['phase']) => play(end, 3000, { phase });
    expect(hear(outcome('playing'), outcome('cleared'), outcome('cleared'))).toEqual([
      [],
      ['cleared'],
      [],
    ]);
    expect(hear(outcome('playing'), outcome('failed'))).toEqual([[], ['failed']]);
    expect(hear(outcome('playing'), outcome('finished'))).toEqual([[], ['finished']]);
    expect(hear(outcome('cleared'))).toEqual([[]]);
  });

  it('waits for a state before setting the baseline', () => {
    const director = createSoundDirector(BUILT_IN_LEVELS);
    expect(director.frame(null, 0)).toEqual([]);
    expect(director.frame(countdown(end, 600), 16)).toEqual([]);
    expect(director.frame(countdown(end, 661), 32)).toEqual(['countdown']);
  });
});

describe('sound director: footsteps and jumps', () => {
  const end = 600 + 3 * TICKS_PER_SECOND;
  const run = { vx: MAX_SPEED, vy: 0 };

  it('steps on each footfall of the run bob, in each character’s own sound', () => {
    expect(strideAt(footfall(1))).toBe(strideAt(0) + 1);
    const fireRuns = moving(play(end, 2000), { fire: run });
    const bothRun = moving(play(end, 2000), { fire: run, water: { vx: -MAX_SPEED, vy: 0 } });
    expect(
      hearAt(
        [fireRuns, 0],
        [fireRuns, footfall(1) - 50],
        [fireRuns, footfall(1)],
        [fireRuns, footfall(1) + 16],
        [bothRun, footfall(2)],
      ),
    ).toEqual([[], [], ['stepFire'], [], ['stepFire', 'stepWater']]);
  });

  it('makes no steps standing, riding a platform, in the air, dead or outside play', () => {
    const at = (view: ViewState) => hearAt([view, 0], [view, footfall(1)])[1];
    expect(at(play(end, 2000))).toEqual([]);
    expect(at(moving(play(end, 2000), { fire: { vx: 2.5, vy: 0 } }))).toEqual([]);
    expect(at(moving(play(end, 2000), { fire: { vx: MAX_SPEED, vy: 8 } }))).toEqual([]);
    const dead = { ...run, alive: false };
    expect(at(moving(play(end, 2000), { fire: dead }))).toEqual([]);
    expect(at(moving(play(end, 2000, { phase: 'paused' }), { fire: run }))).toEqual([]);
  });

  it('jumps once as a character takes off, and not on a pool’s edge or the lift', () => {
    const rising = (vy: number) => moving(play(end, 2000), { water: { vx: 0, vy } });
    expect(
      hear(rising(0), rising(-17), rising(-15), rising(-4), rising(6), rising(0), rising(-17)),
    ).toEqual([[], ['jumpWater'], [], [], [], [], ['jumpWater']]);
    // Stepping up out of a pool rises at 10 tiles/s for one state; the lift at 3.
    expect(hear(rising(0), rising(-10), rising(0), rising(-3))).toEqual([[], [], [], []]);
    // A jump from a run is a jump, not a step, even on a footfall.
    const fire = (vy: number) => moving(play(end, 2000), { fire: { vx: MAX_SPEED, vy } });
    expect(hearAt([fire(0), 0], [fire(-17), footfall(1)])).toEqual([[], ['jumpFire']]);
  });

  it('keeps every moving platform slower than a run sideways and than a take-off upwards', () => {
    expect(TAKE_OFF_SPEED).toBeLessThan(JUMP_SPEED);
    for (const level of BUILT_IN_LEVELS) {
      for (const mover of level.movers) {
        const sideways = mover.from[1] === mover.to[1];
        if (sideways) expect(isRunning({ vx: mover.speed, vy: 0 }), mover.id).toBe(false);
        else expect(mover.speed, mover.id).toBeLessThan(TAKE_OFF_SPEED);
      }
    }
  });
});
