// Pure model of the big screen: a short buffer of published states, placed on a timeline by their simulation `tick`
// and sampled about 60 ms behind the newest one, so the 20 Hz stream draws as smooth movement (as in Super
// Autorama). Only the bar and the ball move between states; everything else is read from a state as is.
import { TICKS_PER_SECOND, type BandejaPublicState } from '../contracts.js';
import type { Bar } from '../rules/physics.js';
import type { SceneBall } from './scene.js';

export const RENDER_DELAY_MS = 60;
const MS_PER_TICK = 1000 / TICKS_PER_SECOND;
/**
 * A state this much later than the clock estimate means a stall: re-synchronise. The server stops its loop in the
 * lobby, so the simulation time stands still there while the local clock runs on.
 */
const RESYNC_MS = 250;
/** The clock estimate drifts towards later arrivals by this much per state, so a slower network is followed. */
const CREEP_MS = 0.5;
/** Farther than this between two states, the ball was replaced (a point or a loss), not moved: no blending. */
const BALL_JUMP = 150;

export interface Frame {
  /** The newest state received: the HUD shows it as is. */
  readonly latest: BandejaPublicState;
  /** The state the render tick falls in (the earlier of the two being blended). */
  readonly state: BandejaPublicState;
  /** Simulation tick being drawn (fractional). */
  readonly tick: number;
  readonly bar: Bar;
  readonly ball: SceneBall | null;
}

export interface DisplayModel {
  /** A public state arrived at local time `at` (ms). */
  push(state: BandejaPublicState, at: number): void;
  /** What to draw at local time `now` (ms); null before the first state. */
  sample(now: number): Frame | null;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** A minimal shape check: the server owns the state, but the big screen must not crash on an unexpected one. */
export function isPublicState(value: unknown): value is BandejaPublicState {
  if (typeof value !== 'object' || value === null) return false;
  const state = value as Record<string, unknown>;
  return (
    typeof state.phase === 'string' &&
    typeof state.tick === 'number' &&
    typeof state.seats === 'object' &&
    state.seats !== null &&
    typeof state.bar === 'object' &&
    state.bar !== null &&
    Array.isArray(state.leaderboard)
  );
}

function blend(a: BandejaPublicState, b: BandejaPublicState, t: number, tick: number): Frame {
  const bar = { left: lerp(a.bar.left, b.bar.left, t), right: lerp(a.bar.right, b.bar.right, t) };
  const near = t < 0.5 ? a : b;
  let ball: SceneBall | null = near.ball;
  if (
    a.ball &&
    b.ball &&
    a.matchId === b.matchId &&
    a.score === b.score &&
    Math.hypot(b.ball.x - a.ball.x, b.ball.y - a.ball.y) < BALL_JUMP
  ) {
    ball = {
      x: lerp(a.ball.x, b.ball.x, t),
      y: lerp(a.ball.y, b.ball.y, t),
      graceEndTick: near.ball?.graceEndTick ?? null,
    };
  }
  return { latest: b, state: a, tick, bar, ball };
}

export function createDisplayModel(delayMs = RENDER_DELAY_MS): DisplayModel {
  const entries: BandejaPublicState[] = [];
  /** Local time minus simulation time, as early as states have been seen to arrive. */
  let offset: number | undefined;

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
        entries[entries.length - 1] = state;
        return;
      }
      const observed = at - state.tick * MS_PER_TICK;
      offset =
        offset === undefined || observed - offset > RESYNC_MS
          ? observed
          : Math.min(offset + CREEP_MS, observed);
      entries.push(state);
    },
    sample(now) {
      const first = entries[0];
      const last = entries.at(-1);
      if (!first || !last || offset === undefined) return null;
      const tick = (now - offset - delayMs) / MS_PER_TICK;
      const withLatest = (frame: Frame): Frame => ({ ...frame, latest: last });
      if (tick <= first.tick) return withLatest(blend(first, first, 1, tick));
      if (tick >= last.tick) {
        if (entries.length > 2) entries.splice(0, entries.length - 2);
        return withLatest(blend(last, last, 1, tick));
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
      const t = Math.min(Math.max((tick - a.tick) / (b.tick - a.tick), 0), 1);
      return withLatest(blend(a, b, t, tick));
    },
  };
}
