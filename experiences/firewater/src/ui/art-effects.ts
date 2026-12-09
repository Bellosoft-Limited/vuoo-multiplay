// Short effects on the big screen, started by events (a death, a gem, a door) or by a lever seen toggling in the
// state. Each is drawn from its age alone; particles spread by a seeded pseudo-random, never `Math.random`.
import type { DeathCause, Element } from '../contracts.js';
import {
  circle,
  easeOut,
  group,
  PALETTE,
  rect,
  seededRandom,
  sparkle,
  withAlpha,
  type Shape,
} from './art-shapes.js';
import { DOOR_HALF_W, DOOR_TOP } from './art-world.js';

export type SceneEffect =
  | {
      readonly kind: 'death';
      readonly element: Element;
      readonly cause: DeathCause;
      readonly startMs: number;
      readonly seed: number;
    }
  | {
      readonly kind: 'gem';
      readonly element: Element;
      readonly gemIndex: number;
      readonly startMs: number;
      readonly seed: number;
    }
  | {
      readonly kind: 'door';
      readonly element: Element;
      readonly startMs: number;
      readonly seed: number;
    }
  | {
      readonly kind: 'lever';
      readonly deviceIndex: number;
      readonly on: boolean;
      readonly startMs: number;
      readonly seed: number;
    };

/** How long each effect lasts, in ms. */
export const EFFECT_MS: Readonly<Record<SceneEffect['kind'], number>> = {
  death: 800,
  gem: 650,
  door: 1100,
  lever: 400,
};

const SMOKE: Readonly<Record<DeathCause, readonly [string, string]>> = {
  lava: ['#ff8a3d', '#5a3a30'],
  water: ['#d8f2ff', '#7f9bb8'],
  acid: ['#b6f56a', '#3d6b2a'],
};

/** A puff where a character vanished: smoke in the colour of what killed it, and sparks of its own colour. */
export function deathPuff(
  x: number,
  y: number,
  element: Element,
  cause: DeathCause,
  progress: number,
  seed: number,
): Shape {
  const random = seededRandom(seed);
  const [light, dark] = SMOKE[cause];
  const spread = easeOut(progress);
  const fade = 1 - progress;
  const shapes: Shape[] = [];
  for (let i = 0; i < 9; i += 1) {
    const angle = (i / 9) * Math.PI * 2 + random() * 0.5;
    const distance = 0.3 + random() * 0.45;
    const r = 0.12 + random() * 0.12;
    shapes.push(
      circle(
        Math.cos(angle) * distance * spread,
        Math.sin(angle) * distance * spread - progress * 0.35,
        r * (0.6 + spread * 0.8),
        { fill: withAlpha(i % 2 === 0 ? light : dark, 0.75 * fade) },
      ),
    );
  }
  const color = PALETTE[element].light;
  for (let i = 0; i < 6; i += 1) {
    const angle = random() * Math.PI * 2;
    const distance = 0.5 + random() * 0.6;
    shapes.push(
      sparkle(
        Math.cos(angle) * distance * spread,
        Math.sin(angle) * distance * spread,
        0.09 * fade,
        { fill: withAlpha(color, fade) },
      ),
    );
  }
  return group(x, y, shapes, { tag: 'effect:death' });
}

/** A ring and sparkles where a gem was collected. */
export function gemSparkle(
  x: number,
  y: number,
  element: Element,
  progress: number,
  seed: number,
): Shape {
  const random = seededRandom(seed);
  const spread = easeOut(progress);
  const fade = 1 - progress;
  const color = PALETTE[element].light;
  const shapes: Shape[] = [
    circle(0, 0, 0.15 + spread * 0.55, {
      stroke: { color: withAlpha(color, fade), width: 0.05 * fade + 0.01 },
    }),
  ];
  for (let i = 0; i < 7; i += 1) {
    const angle = (i / 7) * Math.PI * 2 + random() * 0.6;
    const distance = 0.35 + random() * 0.4;
    shapes.push(
      sparkle(
        Math.cos(angle) * distance * spread,
        Math.sin(angle) * distance * spread - spread * 0.2,
        0.12 * fade,
        {
          fill: withAlpha(i % 2 === 0 ? '#ffffff' : color, fade),
        },
      ),
    );
  }
  return group(x, y, shapes, { tag: 'effect:gem' });
}

/** Light bursting from a door that just opened, over the door as drawn ((x, y) the centre of its 1 × 2 cells). */
export function doorBurst(
  x: number,
  y: number,
  element: Element,
  progress: number,
  seed: number,
): Shape {
  const random = seededRandom(seed);
  const spread = easeOut(progress);
  const fade = 1 - progress;
  const color = PALETTE[element].light;
  const shapes: Shape[] = [
    rect(-DOOR_HALF_W, DOOR_TOP, DOOR_HALF_W * 2, 1 - DOOR_TOP, {
      r: DOOR_HALF_W * 0.8,
      fill: withAlpha('#ffffff', 0.5 * fade * fade),
    }),
    circle(0, 0, 0.6 + spread * 1.2, {
      stroke: { color: withAlpha(color, fade), width: 0.07 * fade },
    }),
    circle(0, 0, 0.3 + spread * 0.8, {
      stroke: { color: withAlpha('#ffffff', 0.8 * fade), width: 0.04 * fade },
    }),
  ];
  for (let i = 0; i < 10; i += 1) {
    const angle = random() * Math.PI * 2;
    const distance = 0.8 + random() * 0.9;
    shapes.push(
      sparkle(
        Math.cos(angle) * distance * spread,
        Math.sin(angle) * distance * spread,
        0.13 * fade,
        {
          fill: withAlpha(color, fade),
        },
      ),
    );
  }
  return group(x, y, shapes, { tag: 'effect:door' });
}

/** A click flash on a lever's knob. */
export function leverClick(x: number, y: number, color: string, progress: number): Shape {
  const fade = 1 - progress;
  const spread = easeOut(progress);
  const shapes: Shape[] = [
    circle(0, 0, 0.1 + spread * 0.35, { stroke: { color: withAlpha(color, fade), width: 0.04 } }),
  ];
  for (let i = 0; i < 6; i += 1) {
    const angle = (i / 6) * Math.PI * 2;
    shapes.push(
      sparkle(Math.cos(angle) * 0.3 * spread, Math.sin(angle) * 0.3 * spread, 0.07 * fade, {
        fill: withAlpha('#ffffff', fade),
      }),
    );
  }
  return group(x, y, shapes, { tag: 'effect:lever' });
}
