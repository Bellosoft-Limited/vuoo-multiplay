// Pure: what the big screen should sound like (GDD §7, "Sound"). Turns the game events and the drawn frames into
// named cues, and the phase into a music loop; `sound-board.ts` plays them. No audio here, so every decision can be
// tested without a browser.
import type { ExperienceEvent } from '@vuoo/experience-sdk/client';

import {
  doorOpenedPayloadSchema,
  ELEMENTS,
  FIREWATER_EVENTS,
  gemCollectedPayloadSchema,
  playerDiedPayloadSchema,
  type DeathCause,
  type Element,
  type Phase,
} from '../contracts.js';
import type { Level } from '../rules/level.js';
import type { ViewState } from './interpolation.js';
import { countdownDigit, goFlashTick, isRunning, strideAt } from './scene.js';

export const CUES = [
  'countdown',
  'go',
  'gemFire',
  'gemWater',
  'doorOpen',
  'deathLava',
  'deathWater',
  'deathAcid',
  'respawn',
  'stepFire',
  'stepWater',
  'jumpFire',
  'jumpWater',
  'leverOn',
  'leverOff',
  'buttonDown',
  'buttonUp',
  'clockTick',
  'cleared',
  'failed',
  'finished',
] as const;
export type Cue = (typeof CUES)[number];

/** The music loops: one while the players join, one while they play. */
export type MusicMode = 'lobby' | 'level' | 'none';

/**
 * The music of a phase: the lobby's loop while the players join, the level's while they play, and none in the 3-2-1, a
 * pause or a result, so the beeps and fanfares stand alone.
 */
export function musicFor(phase: Phase | undefined): MusicMode {
  if (phase === 'lobby') return 'lobby';
  return phase === 'playing' ? 'level' : 'none';
}

/** The clock ticks on each second the timer shows from this many seconds left down to 1. */
export const TICK_FROM_S = 10;

/**
 * A take-off, as drawn: rising faster than this, in tiles/s. A jump leaves the ground at `JUMP_SPEED` (19); stepping
 * up out of a pool (`STEP_UP`, half a tile within one published state, 3 steps apart) rises at 10, and the lift at 3.
 */
export const TAKE_OFF_SPEED = 12;

const GEM_CUES: Readonly<Record<Element, Cue>> = { fire: 'gemFire', water: 'gemWater' };
const STEP_CUES: Readonly<Record<Element, Cue>> = { fire: 'stepFire', water: 'stepWater' };
const JUMP_CUES: Readonly<Record<Element, Cue>> = { fire: 'jumpFire', water: 'jumpWater' };
const DEATH_CUES: Readonly<Record<DeathCause, Cue>> = {
  lava: 'deathLava',
  water: 'deathWater',
  acid: 'deathAcid',
};
const OUTCOME_CUES: Readonly<Partial<Record<Phase, Cue>>> = {
  cleared: 'cleared',
  failed: 'failed',
  finished: 'finished',
};

/** Whole seconds left as the timer shows them (rounded up: 0.2 s left still shows 0:01). */
const shownSeconds = (clockMs: number) => Math.ceil(clockMs / 1000);

/**
 * Each character jumps as it starts to rise, and steps on each footfall of its run bob (`footfall`: a new stride began
 * since the last frame). Read from the drawn motion: the state carries positions only.
 */
function movementCues(before: ViewState, view: ViewState, footfall: boolean): Cue[] {
  const cues: Cue[] = [];
  for (const element of ELEMENTS) {
    const now = view.characters[element];
    const then = before.characters[element];
    if (!now.alive || !then.alive) continue;
    if (-now.vy > TAKE_OFF_SPEED && -then.vy <= TAKE_OFF_SPEED) cues.push(JUMP_CUES[element]);
    else if (footfall && isRunning(now)) cues.push(STEP_CUES[element]);
  }
  return cues;
}

/** A lever clicks on and clunks off; a hold button thuds down and pops up. Only within one attempt at a level. */
function deviceCues(levels: readonly Level[], before: ViewState, view: ViewState): Cue[] {
  const cues: Cue[] = [];
  levels[view.levelIndex]?.devices.forEach((device, index) => {
    const on = view.devices[index] ?? false;
    if ((before.devices[index] ?? false) === on) return;
    if (device.kind === 'lever') cues.push(on ? 'leverOn' : 'leverOff');
    else cues.push(on ? 'buttonDown' : 'buttonUp');
  });
  return cues;
}

export interface SoundDirector {
  /** Cues for a game event. The screen plays them when its delayed drawing reaches the event. */
  event(event: ExperienceEvent): Cue[];
  /**
   * Cues for the frame being drawn at local time `timeMs` (the time the art animates with): each 3-2-1 digit and "Go!"
   * as they appear, the timer's last seconds, respawns, footsteps and jumps, levers and buttons, and the outcome when
   * the level ends.
   */
  frame(view: ViewState | null, timeMs: number): Cue[];
}

/** The cues of a room that plays `levels` (`levelSetOfRoom`): the devices of the level on screen tell levers from buttons. */
export function createSoundDirector(levels: readonly Level[]): SoundDirector {
  let before: ViewState | undefined;
  let beforeMs = 0;
  /** The "go" (its tick) already heard, so "Go!" sounds once however many frames show it. */
  let heardGo: number | null = null;

  return {
    event(event) {
      switch (event.type) {
        case FIREWATER_EVENTS.gemCollected: {
          const gem = gemCollectedPayloadSchema.safeParse(event.payload);
          return gem.success ? [GEM_CUES[gem.data.element]] : [];
        }
        case FIREWATER_EVENTS.doorOpened:
          return doorOpenedPayloadSchema.safeParse(event.payload).success ? ['doorOpen'] : [];
        case FIREWATER_EVENTS.playerDied: {
          const death = playerDiedPayloadSchema.safeParse(event.payload);
          return death.success ? [DEATH_CUES[death.data.cause]] : [];
        }
        default:
          return [];
      }
    },

    frame(view, timeMs) {
      if (!view) return [];
      const was = before;
      const footfall = strideAt(timeMs) !== strideAt(beforeMs);
      before = view;
      beforeMs = timeMs;
      const go = goFlashTick(view);
      const freshGo = go !== null && go !== heardGo;
      if (go !== null) heardGo = go;
      // The first frame only sets the baseline: a screen that opens mid-level does not replay what is on it already.
      if (!was) return [];

      const cues: Cue[] = [];
      const sameAttempt = was.levelIndex === view.levelIndex && was.attempt === view.attempt;
      const digit = countdownDigit(view);
      if (digit !== null && (digit !== countdownDigit(was) || !sameAttempt)) cues.push('countdown');
      if (freshGo) cues.push('go');
      if (sameAttempt) {
        if (view.phase === 'playing' && was.phase === 'playing') {
          const seconds = shownSeconds(view.clockMs);
          if (seconds >= 1 && seconds <= TICK_FROM_S && seconds < shownSeconds(was.clockMs)) {
            cues.push('clockTick');
          }
          for (const element of ELEMENTS) {
            if (view.characters[element].alive && !was.characters[element].alive) {
              cues.push('respawn');
            }
          }
          cues.push(...movementCues(was, view, footfall));
        }
        cues.push(...deviceCues(levels, was, view));
      }
      const outcome = view.phase === was.phase ? undefined : OUTCOME_CUES[view.phase];
      if (outcome) cues.push(outcome);
      return cues;
    },
  };
}
