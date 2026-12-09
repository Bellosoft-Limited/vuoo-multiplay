// Pure: what the Display should sound like (GDD §7, "Sound"). Turns the game events, the countdown lights and the
// interpolated cars into named cues, engine voices and a music mode; `sound-board.ts` plays them. No audio here, so
// every decision can be tested without a browser.
import type { ExperienceEvent } from '@vuoo/experience-sdk/client';

import {
  bananaResolvedPayloadSchema,
  carDeslottedPayloadSchema,
  carEliminatedPayloadSchema,
  lapCompletedPayloadSchema,
  powerUpUsedPayloadSchema,
  SUPERAUTORAMA_EVENTS,
  THROTTLE_MAX,
  type RacePhase,
  type SuperautoramaPublicState,
} from '../contracts.js';
import { V_MAX } from '../rules/physics.js';
import type { FrameCar } from './display-model.js';
import type { CountdownLights } from './scene.js';

export const CUES = [
  'countdown',
  'go',
  'lap',
  'finalLap',
  'finish',
  'deslot',
  'eliminated',
  'bananaSlip',
  'shieldBlock',
  'pickup',
  'shield',
  'boost',
  'bananaThrow',
  'raceEnd',
  'abort',
  'cupFanfare',
] as const;
export type Cue = (typeof CUES)[number];

/** `lobby` while players gather, `race` under the engines, `none` for the countdown and the ceremonies. */
export type MusicMode = 'lobby' | 'race' | 'none';

/** One car's electric motor: its whine follows the speed and the throttle. */
export interface EngineVoice {
  readonly lane: number;
  /** Hz. */
  readonly frequency: number;
  /** 0..1, before the engine bus volume. */
  readonly gain: number;
}

export const ENGINE_IDLE_HZ = 50;
export const ENGINE_SPAN_HZ = 230;
/** How much the throttle alone raises the pitch: a car revving on the grid. */
const ENGINE_REV_HZ = 30;
const ENGINE_IDLE_GAIN = 0.25;

export function musicFor(phase: RacePhase): MusicMode {
  if (phase === 'lobby') return 'lobby';
  if (phase === 'racing') return 'race';
  return 'none';
}

/** The motors to hear in a frame: only while racing or on the grid, and never from a car off the slot or out. */
export function engineVoices(
  phase: RacePhase | undefined,
  cars: readonly FrameCar[],
): EngineVoice[] {
  if (phase !== 'countdown' && phase !== 'racing') return [];
  return cars
    .filter((car) => car.status === 'run' || car.status === 'fin')
    .map((car) => {
      const speed = Math.min(Math.max(car.v / V_MAX, 0), 1);
      // A car past the line coasts: it is heard by its speed, not its driver's finger.
      const throttle =
        car.status === 'fin' ? 0 : Math.min(Math.max(car.throttle / THROTTLE_MAX, 0), 1);
      return {
        lane: car.lane,
        frequency: ENGINE_IDLE_HZ + ENGINE_SPAN_HZ * speed + ENGINE_REV_HZ * throttle,
        gain: ENGINE_IDLE_GAIN + (1 - ENGINE_IDLE_GAIN) * Math.max(throttle, speed * 0.6),
      };
    });
}

export interface SoundDirector {
  /** Cues for a game event; `state` is the newest public state (for the number of laps). */
  event(event: ExperienceEvent, state: SuperautoramaPublicState | null): Cue[];
  /** Cues for the countdown lights of the frame being drawn: a beep per red light, a higher one for green. */
  lights(lights: CountdownLights | null): Cue[];
}

export function createSoundDirector(): SoundDirector {
  let shownLights: CountdownLights | null | undefined;
  /** The race whose final lap has been announced, so the bell rings once, for the leader. */
  let finalLapRace = 0;

  return {
    event(event, state) {
      switch (event.type) {
        case SUPERAUTORAMA_EVENTS.lapCompleted: {
          const lap = lapCompletedPayloadSchema.safeParse(event.payload);
          if (!lap.success) return [];
          const laps = state?.laps ?? 0;
          if (laps > 0 && lap.data.lap >= laps) return ['finish'];
          if (laps > 1 && lap.data.lap === laps - 1 && finalLapRace !== lap.data.raceId) {
            finalLapRace = lap.data.raceId;
            return ['finalLap'];
          }
          return ['lap'];
        }
        case SUPERAUTORAMA_EVENTS.carDeslotted:
          // A banana is heard when it is resolved; this is the crash that follows either way.
          return carDeslottedPayloadSchema.safeParse(event.payload).success ? ['deslot'] : [];
        case SUPERAUTORAMA_EVENTS.carEliminated:
          return carEliminatedPayloadSchema.safeParse(event.payload).success ? ['eliminated'] : [];
        case SUPERAUTORAMA_EVENTS.bananaResolved: {
          const banana = bananaResolvedPayloadSchema.safeParse(event.payload);
          if (!banana.success) return [];
          if (banana.data.outcome === 'hit') return ['bananaSlip'];
          if (banana.data.outcome === 'blocked') return ['shieldBlock'];
          return [];
        }
        case SUPERAUTORAMA_EVENTS.powerUpAwarded:
          return ['pickup'];
        case SUPERAUTORAMA_EVENTS.powerUpUsed: {
          const used = powerUpUsedPayloadSchema.safeParse(event.payload);
          if (!used.success) return [];
          if (used.data.powerUp === 'shield') return ['shield'];
          if (used.data.powerUp === 'boost') return ['boost'];
          return ['bananaThrow'];
        }
        case SUPERAUTORAMA_EVENTS.raceFinished:
          return ['raceEnd'];
        case SUPERAUTORAMA_EVENTS.raceAborted:
          return ['abort'];
        case SUPERAUTORAMA_EVENTS.cupFinished:
          return ['cupFanfare'];
        default:
          return [];
      }
    },
    lights(lights) {
      const before = shownLights;
      shownLights = lights;
      // The first frame only sets the baseline: a Display that joins mid-countdown does not beep for lights already on.
      if (before === undefined || !lights) return [];
      if (lights.green) return before?.green ? [] : ['go'];
      return lights.red > (before?.red ?? 0) ? ['countdown'] : [];
    },
  };
}
