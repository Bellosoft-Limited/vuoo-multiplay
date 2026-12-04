// Pure model of the Display: a short buffer of published states, placed on a timeline by their simulation `tick`
// and sampled about 60 ms behind the newest one, so the 20 Hz stream draws as smooth movement. It also derives what
// the state implies but does not carry: when a car flew off (from the penalty left) and how fast it was going.
import {
  TICKS_PER_SECOND,
  WIRE_SCALE,
  type CarStatus,
  type SuperautoramaPublicState,
} from '../contracts.js';
import type { SceneCar } from './scene.js';

export const RENDER_DELAY_MS = 60;
const MS_PER_TICK = 1000 / TICKS_PER_SECOND;
/** At most this far past the newest state, a running car is moved on by its speed. */
const MAX_EXTRAPOLATION_MS = 100;
/** A state this much later than the clock estimate means a stall (or a sleeping tab): re-synchronise. */
const RESYNC_MS = 1000;
/** The clock estimate drifts towards later arrivals by this much per state, so a slower network is followed. */
const CREEP_MS = 0.5;
/** Speed assumed for a car whose speed before it flew off was never seen (e.g. the Display joined late). */
const DEFAULT_OFF_SPEED = 300;

export interface FrameCar extends SceneCar {
  readonly participantId: string;
  readonly v: number;
  readonly lap: number;
  readonly position: number;
  readonly throttle: number;
}

export interface Frame {
  /** The newest state received: the HUD shows it as is. */
  readonly latest: SuperautoramaPublicState;
  /** The state the render tick falls in (the earlier of the two being blended). */
  readonly state: SuperautoramaPublicState;
  /** Simulation tick being drawn (fractional). */
  readonly tick: number;
  readonly cars: readonly FrameCar[];
}

interface Car {
  readonly lane: number;
  readonly participantId: string;
  /** Distance in virtual pixels. */
  readonly s: number;
  readonly v: number;
  readonly lap: number;
  readonly position: number;
  readonly status: CarStatus;
  readonly warn: boolean;
  readonly penaltyTicks: number;
  readonly throttle: number;
  readonly offSpeed: number;
  readonly shielded: boolean;
  readonly boosted: boolean;
}

interface Entry {
  readonly tick: number;
  readonly state: SuperautoramaPublicState;
  readonly cars: ReadonlyMap<number, Car>;
}

export interface DisplayModel {
  /** A public state arrived at local time `at` (ms). */
  push(state: SuperautoramaPublicState, at: number): void;
  /** What to draw at local time `now` (ms); null before the first state. */
  sample(now: number): Frame | null;
}

export interface DisplayModelOptions {
  /** Penalty length from the configuration: the state carries only the ticks left. */
  readonly deslotPenaltyMs: number;
  readonly delayMs?: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** A minimal shape check: the server owns the state, but a Display must not crash on an unexpected one. */
export function isPublicState(value: unknown): value is SuperautoramaPublicState {
  if (typeof value !== 'object' || value === null) return false;
  const state = value as Partial<SuperautoramaPublicState>;
  return (
    typeof state.phase === 'string' &&
    typeof state.tick === 'number' &&
    Array.isArray(state.cars) &&
    Array.isArray(state.seats) &&
    Array.isArray(state.waiting) &&
    Array.isArray(state.bestLaps)
  );
}

export function createDisplayModel(options: DisplayModelOptions): DisplayModel {
  const delayMs = options.delayMs ?? RENDER_DELAY_MS;
  const penaltyTotal = Math.round(options.deslotPenaltyMs / MS_PER_TICK);
  const entries: Entry[] = [];
  /** Local time minus simulation time, as early as states have been seen to arrive. */
  let offset: number | undefined;

  function toEntry(state: SuperautoramaPublicState, previous: Entry | undefined): Entry {
    const cars = new Map<number, Car>();
    const sameRace = previous?.state.raceId === state.raceId;
    for (const wire of state.cars) {
      const before = sameRace ? previous.cars.get(wire.lane) : undefined;
      let offSpeed = 0;
      if (wire.status === 'off') {
        if (before?.status === 'off') offSpeed = before.offSpeed;
        else if (before && before.v > 0) offSpeed = before.v;
        else offSpeed = wire.v > 0 ? wire.v : DEFAULT_OFF_SPEED;
      }
      cars.set(wire.lane, {
        lane: wire.lane,
        participantId: wire.participantId,
        s: wire.s / WIRE_SCALE,
        v: wire.v,
        lap: wire.lap,
        position: wire.position,
        status: wire.status,
        warn: wire.warn,
        penaltyTicks: wire.penaltyTicks,
        throttle: wire.throttle,
        offSpeed,
        shielded: wire.shieldTicks > 0,
        boosted: wire.boostTicks > 0,
      });
    }
    return { tick: state.tick, state, cars };
  }

  /** Tick at which a car that is `off` in `entry` flew off. */
  const deslotTick = (entry: Entry, car: Car) =>
    entry.tick - Math.max(0, penaltyTotal - car.penaltyTicks);

  function frameCar(car: Car, overrides: Partial<FrameCar>): FrameCar {
    return {
      lane: car.lane,
      participantId: car.participantId,
      s: car.s,
      v: car.v,
      lap: car.lap,
      position: car.position,
      status: car.status,
      warn: car.warn,
      throttle: car.throttle,
      offSpeed: car.offSpeed,
      shielded: car.shielded,
      boosted: car.boosted,
      offElapsedMs: null,
      penaltyLeftMs: 0,
      ...overrides,
    };
  }

  function offCar(entry: Entry, car: Car, tick: number): FrameCar {
    const since = deslotTick(entry, car);
    return frameCar(car, {
      status: 'off',
      warn: false,
      offElapsedMs: Math.max(0, tick - since) * MS_PER_TICK,
      penaltyLeftMs: Math.max(0, since + penaltyTotal - tick) * MS_PER_TICK,
    });
  }

  /** The cars at `tick`, between its state in `a` and in `b` (possibly the same entry). */
  function carsAt(a: Entry, b: Entry, tick: number): FrameCar[] {
    const out: FrameCar[] = [];
    const span = b.tick - a.tick;
    const t = span > 0 ? Math.min(Math.max((tick - a.tick) / span, 0), 1) : 1;
    const sameRace = a.state.raceId === b.state.raceId;
    for (const now of b.cars.values()) {
      const then = sameRace ? a.cars.get(now.lane) : undefined;
      if (!then || a === b) {
        if (now.status === 'off') {
          out.push(offCar(b, now, tick));
        } else if (now.status === 'run' && tick > b.tick) {
          const ahead = Math.min((tick - b.tick) * MS_PER_TICK, MAX_EXTRAPOLATION_MS);
          out.push(frameCar(now, { s: now.s + (now.v * ahead) / 1000 }));
        } else {
          out.push(frameCar(now, {}));
        }
        continue;
      }
      if (now.status === 'off') {
        // Still running before the moment it flew off; flying from then on.
        if (then.status !== 'off' && tick < deslotTick(b, now)) {
          out.push(frameCar(then, { s: Math.min(lerp(then.s, now.s, t), now.s) }));
        } else {
          out.push(offCar(b, now, tick));
        }
        continue;
      }
      if (then.status === 'off') {
        const back = deslotTick(a, then) + penaltyTotal;
        if (tick < back) out.push(offCar(a, then, tick));
        else out.push(frameCar(now, { s: Math.max(then.s, lerp(then.s, now.s, t)) }));
        continue;
      }
      const near = t < 0.5 ? then : now;
      out.push(
        frameCar(near, {
          s: lerp(then.s, now.s, t),
          v: lerp(then.v, now.v, t),
        }),
      );
    }
    return out;
  }

  return {
    push(state, at) {
      const last = entries.at(-1);
      if (last && state.tick < last.tick) {
        // A new instance (room restarted): start over.
        entries.length = 0;
        offset = undefined;
      }
      const previous = entries.at(-1);
      if (previous && state.tick === previous.tick) {
        entries[entries.length - 1] = toEntry(state, entries.at(-2));
        return;
      }
      const observed = at - state.tick * MS_PER_TICK;
      offset =
        offset === undefined || observed - offset > RESYNC_MS
          ? observed
          : Math.min(offset + CREEP_MS, observed);
      entries.push(toEntry(state, previous));
    },
    sample(now) {
      const first = entries[0];
      const last = entries.at(-1);
      if (!first || !last || offset === undefined) return null;
      const tick = (now - offset - delayMs) / MS_PER_TICK;
      if (tick <= first.tick) {
        return { latest: last.state, state: first.state, tick, cars: carsAt(first, first, tick) };
      }
      if (tick >= last.tick) {
        if (entries.length > 2) entries.splice(0, entries.length - 2);
        return { latest: last.state, state: last.state, tick, cars: carsAt(last, last, tick) };
      }
      let index = entries.findIndex((entry) => entry.tick > tick);
      if (index < 1) index = 1;
      // Forget what is far in the past, keeping the entry just before the render tick.
      if (index > 2) {
        entries.splice(0, index - 1);
        index = 1;
      }
      const a = entries[index - 1] ?? first;
      const b = entries[index] ?? last;
      return { latest: last.state, state: a.state, tick, cars: carsAt(a, b, tick) };
    },
  };
}
