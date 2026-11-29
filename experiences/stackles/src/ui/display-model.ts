// Pure model of the Display: a short buffer of published states, sampled ~100 ms in the past and
// interpolated, so the 20 Hz stream looks like smooth 60 fps movement (the cost is the small delay).
import type { ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';

import { WIRE_SCALE, stacklesPublicStateSchema, type StacklesPublicState } from '../contracts.js';

export interface SampleBody {
  id: number;
  /** Top-left corner in tiles. */
  x: number;
  y: number;
  /** Horizontal intent: -1, 0 or 1. */
  d: number;
  grounded: boolean;
  ghost: boolean;
  entered: boolean;
}

export interface Sample {
  phase: StacklesPublicState['phase'];
  level: number;
  /** Camera left edge in tiles. */
  cam: number;
  open: boolean;
  star: { x: number; y: number; held: boolean };
  bodies: SampleBody[];
}

export const RENDER_DELAY_MS = 100;
/** A jump of this many tiles between two states is a respawn, not movement: do not slide across the level. */
const TELEPORT_TILES = 3;

interface Entry {
  at: number;
  state: StacklesPublicState;
}

const tiles = (wire: number) => wire / WIRE_SCALE;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function toBody(wire: StacklesPublicState['bodies'][number]): SampleBody {
  return {
    id: wire.id,
    x: tiles(wire.x),
    y: tiles(wire.y),
    d: wire.d,
    grounded: wire.g,
    ghost: wire.gh,
    entered: wire.en,
  };
}

function blend(a: StacklesPublicState, b: StacklesPublicState, t: number): Sample {
  const before = new Map(a.bodies.map((body) => [body.id, body]));
  const bodies = b.bodies.map((now) => {
    const then = before.get(now.id);
    if (!then) return toBody(now);
    const near = t < 0.5 ? then : now;
    const jump = Math.hypot(tiles(now.x - then.x), tiles(now.y - then.y));
    if (jump > TELEPORT_TILES) return toBody(near);
    return { ...toBody(near), x: tiles(lerp(then.x, now.x, t)), y: tiles(lerp(then.y, now.y, t)) };
  });
  const near = t < 0.5 ? a : b;
  const starJump = Math.hypot(tiles(b.star.x - a.star.x), tiles(b.star.y - a.star.y));
  return {
    phase: near.phase,
    level: near.level,
    cam: tiles(lerp(a.cam, b.cam, t)),
    open: near.open,
    star:
      starJump > TELEPORT_TILES
        ? { x: tiles(near.star.x), y: tiles(near.star.y), held: near.star.held }
        : {
            x: tiles(lerp(a.star.x, b.star.x, t)),
            y: tiles(lerp(a.star.y, b.star.y, t)),
            held: near.star.held,
          },
    bodies,
  };
}

function single(state: StacklesPublicState): Sample {
  return {
    phase: state.phase,
    level: state.level,
    cam: tiles(state.cam),
    open: state.open,
    star: { x: tiles(state.star.x), y: tiles(state.star.y), held: state.star.held },
    bodies: state.bodies.map(toBody),
  };
}

export interface StateBuffer {
  push(state: StacklesPublicState, at: number): void;
  /** Interpolated scene to draw at `now` (all times in ms); null before the first state arrives. */
  sample(now: number): Sample | null;
}

export function createStateBuffer(delayMs = RENDER_DELAY_MS): StateBuffer {
  const entries: Entry[] = [];
  return {
    push(state, at) {
      entries.push({ at, state });
    },
    sample(now) {
      const first = entries[0];
      const last = entries.at(-1);
      if (!first || !last) return null;
      const renderAt = now - delayMs;
      if (renderAt <= first.at) return single(first.state);
      if (renderAt >= last.at) return single(last.state);
      let index = entries.findIndex((entry) => entry.at > renderAt);
      if (index < 1) index = 1;
      const a = entries[index - 1];
      const b = entries[index];
      if (!a || !b) return single(last.state);
      // Forget what is far in the past, keeping the entry just before the render time.
      if (index > 2) entries.splice(0, index - 1);
      return blend(a.state, b.state, (renderAt - a.at) / (b.at - a.at));
    },
  };
}

/** Public state of the snapshot, or null while the server has not published a valid one. */
export function publicStateOf(snapshot: ExperienceUiSnapshot): StacklesPublicState | null {
  const parsed = stacklesPublicStateSchema.safeParse(snapshot.publicState);
  return parsed.success ? parsed.data : null;
}
