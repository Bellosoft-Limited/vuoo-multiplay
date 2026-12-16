// Interpolation buffer of the big screen (GDD §7): the published states, placed on a timeline by their simulation
// `tick` and sampled about 80 ms behind the newest one, so the 20 Hz stream draws as smooth 60 fps movement.
// Characters and movers are interpolated; a dead character is hidden, and one that reappears snaps to its spawn
// (it is never tweened across the level). Pure: the caller passes the local time.
import {
  ELEMENTS,
  SUBTILE,
  TICKS_PER_SECOND,
  type CharacterWire,
  type ClearWire,
  type Element,
  type FirewaterPublicState,
  type OutcomeWire,
  type Phase,
} from '../contracts.js';

export const RENDER_DELAY_MS = 80;
const MS_PER_TICK = 1000 / TICKS_PER_SECOND;
/** A state this much later than the clock estimate means a stall, a pause or a sleeping tab: re-synchronise. */
const RESYNC_MS = 1000;
/** The clock estimate drifts towards later arrivals by this much per state, so a slower network is followed. */
const CREEP_MS = 0.5;
/** A move longer than this between two states is a jump (a respawn or a reset), never tweened. */
const TELEPORT_TILES = 3;

/** A character as the screen draws it: positions in tiles, speeds in tiles per second. */
export interface ViewCharacter {
  /** Top-left corner of the body box (`BODY_W` × `BODY_H` tiles). */
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly facing: -1 | 1;
  readonly alive: boolean;
  readonly hearts: number;
  readonly gems: number;
}

/** The public state at the render time, in tiles: what the scene draws. */
export interface ViewState {
  readonly phase: Phase;
  readonly levelIndex: number;
  readonly attempt: number;
  /** Simulation tick being drawn (fractional). */
  readonly tick: number;
  readonly countdownEndTick: number | null;
  /** The latest "go" (end of a 3-2-1) at or before this state, for the "Go!" flash; `null` before any. */
  readonly goTick: number | null;
  readonly clockMs: number;
  readonly timeLimitMs: number;
  /** Heart slots each character has in this level. */
  readonly maxHearts: number;
  readonly roles: FirewaterPublicState['roles'];
  readonly characters: Readonly<Record<Element, ViewCharacter>>;
  readonly devices: readonly boolean[];
  /** Top-left corner of each mover's box, in tiles. */
  readonly movers: readonly (readonly [number, number])[];
  readonly gems: readonly boolean[];
  readonly doorsOpen: FirewaterPublicState['doorsOpen'];
  readonly waitingFor: string | null;
  readonly pausedByHost: boolean;
  readonly outcome: OutcomeWire | null;
  readonly clears: readonly ClearWire[];
}

const tiles = (wire: number) => wire / SUBTILE;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function characterOf(wire: CharacterWire, vx = 0, vy = 0): ViewCharacter {
  return {
    x: tiles(wire.x),
    y: tiles(wire.y),
    vx,
    vy,
    facing: wire.facing,
    alive: wire.alive,
    hearts: wire.hearts,
    gems: wire.gems,
  };
}

/** One public state as is, drawn at `tick` (default its own). */
export function viewOf(
  state: FirewaterPublicState,
  goTick: number | null = state.countdownEndTick,
  tick: number = state.tick,
): ViewState {
  return {
    phase: state.phase,
    levelIndex: state.levelIndex,
    attempt: state.attempt,
    tick,
    countdownEndTick: state.countdownEndTick,
    goTick,
    clockMs: state.clockMs,
    timeLimitMs: state.timeLimitMs,
    maxHearts: state.maxHearts,
    roles: state.roles,
    characters: {
      fire: characterOf(state.characters.fire),
      water: characterOf(state.characters.water),
    },
    devices: state.devices,
    movers: state.movers.map(([x, y]) => [tiles(x), tiles(y)] as const),
    gems: state.gems,
    doorsOpen: state.doorsOpen,
    waitingFor: state.waitingFor,
    pausedByHost: state.pausedByHost,
    outcome: state.outcome,
    clears: state.clears,
  };
}

/** The character between `a` and `b` at `t` (0 at `a`, 1 at `b`), `tick` being the render tick. */
function blendCharacter(
  a: CharacterWire,
  b: CharacterWire,
  t: number,
  aTick: number,
  tick: number,
  seconds: number,
): ViewCharacter {
  if (!a.alive) {
    // Dead at `a`: it reappears (at its spawn, where `b` has it) once its respawn steps run out, never sliding there.
    const back = b.alive && tick >= aTick + a.respawnSteps;
    return back ? characterOf(b) : characterOf(a);
  }
  // Alive at `a`. If dead at `b`, `b` was published at the death, with the body where it died: it stays visible
  // until then, moving towards that spot.
  const jump = Math.hypot(tiles(b.x - a.x), tiles(b.y - a.y));
  if (jump > TELEPORT_TILES) return characterOf(t < 0.5 ? a : { ...b, alive: true });
  const near = t < 0.5 ? a : b;
  return {
    x: tiles(lerp(a.x, b.x, t)),
    y: tiles(lerp(a.y, b.y, t)),
    vx: seconds > 0 ? tiles(b.x - a.x) / seconds : 0,
    vy: seconds > 0 ? tiles(b.y - a.y) / seconds : 0,
    facing: near.facing,
    alive: true,
    hearts: a.hearts,
    gems: a.gems,
  };
}

interface Entry {
  readonly tick: number;
  readonly state: FirewaterPublicState;
  readonly goTick: number | null;
}

function sameAttempt(a: FirewaterPublicState, b: FirewaterPublicState): boolean {
  return a.levelIndex === b.levelIndex && a.attempt === b.attempt;
}

/** The view between entries `a` and `b` (possibly the same) at the render `tick`. */
function blend(a: Entry, b: Entry, tick: number): ViewState {
  const span = b.tick - a.tick;
  if (a === b || span <= 0 || !sameAttempt(a.state, b.state)) {
    return viewOf(a.state, a.goTick, tick);
  }
  const t = Math.min(Math.max((tick - a.tick) / span, 0), 1);
  const seconds = span / TICKS_PER_SECOND;
  const base = viewOf(a.state, a.goTick, tick);
  const characters = {} as Record<Element, ViewCharacter>;
  for (const element of ELEMENTS) {
    characters[element] = blendCharacter(
      a.state.characters[element],
      b.state.characters[element],
      t,
      a.tick,
      tick,
      seconds,
    );
  }
  const movers = a.state.movers.map(([ax, ay], index) => {
    const [bx, by] = b.state.movers[index] ?? [ax, ay];
    return [tiles(lerp(ax, bx, t)), tiles(lerp(ay, by, t))] as const;
  });
  const clockMs =
    a.state.phase === 'playing' && b.state.phase === 'playing'
      ? lerp(a.state.clockMs, b.state.clockMs, t)
      : a.state.clockMs;
  return { ...base, characters, movers, clockMs };
}

export interface StateBuffer {
  /** A public state arrived at local time `at` (ms). */
  push(state: FirewaterPublicState, at: number): void;
  /** What to draw at local time `now` (ms); `null` before the first state. */
  sample(now: number): ViewState | null;
  /** The newest state received, or `null`. */
  latest(): FirewaterPublicState | null;
}

export function createStateBuffer(delayMs = RENDER_DELAY_MS): StateBuffer {
  const entries: Entry[] = [];
  /** Local time minus simulation time, as early as states have been seen to arrive. */
  let offset: number | undefined;

  return {
    push(state, at) {
      const last = entries.at(-1);
      if (last && state.tick < last.tick) {
        // The tick never goes back within a room session: this is a new one (room restarted). Start over.
        entries.length = 0;
        offset = undefined;
      }
      const previous = entries.at(-1);
      const goTick = state.countdownEndTick ?? previous?.goTick ?? null;
      if (previous && state.tick === previous.tick) {
        // A newer state of the same tick (a seat change in the lobby, a pause): it replaces the older one.
        entries[entries.length - 1] = { tick: state.tick, state, goTick };
        return;
      }
      const observed = at - state.tick * MS_PER_TICK;
      offset =
        offset === undefined || observed - offset > RESYNC_MS
          ? observed
          : Math.min(offset + CREEP_MS, observed);
      entries.push({ tick: state.tick, state, goTick });
    },
    sample(now) {
      const first = entries[0];
      const last = entries.at(-1);
      if (!first || !last || offset === undefined) return null;
      const tick = (now - offset - delayMs) / MS_PER_TICK;
      if (tick <= first.tick) return blend(first, first, first.tick);
      if (tick >= last.tick) {
        if (entries.length > 2) entries.splice(0, entries.length - 2);
        return blend(last, last, last.tick);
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
      return blend(a, b, tick);
    },
    latest() {
      return entries.at(-1)?.state ?? null;
    },
  };
}
