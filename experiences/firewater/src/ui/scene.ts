// The rendering seam (GDD §12). Pure: turns the level, the interpolated state, the local time and the running
// effects into a `Scene`: layers of plain shapes in the fixed 32 × 18-tile virtual space. A `Renderer` only draws
// shapes, so the engine can be replaced without touching the game. The background and tiles of a level are built
// once (`staticLayers`) and handed over by identity on every frame, so a renderer may cache them as a bitmap.
import { GRID_H, GRID_W, type Element } from '../contracts.js';
import type { Level } from '../rules/level.js';
import { characterShape } from './art-characters.js';
import {
  deathPuff,
  doorBurst,
  EFFECT_MS,
  gemSparkle,
  leverClick,
  type SceneEffect,
} from './art-effects.js';
import { hudShapes, overlayShapes, type JoinInfo, type TextKit } from './art-hud.js';
import { PALETTE, rect, type Shape } from './art-shapes.js';
import {
  backgroundShapes,
  deviceShapes,
  doorShapes,
  gemShapes,
  linkColor,
  moverShapes,
  poolShapes,
  tileShapes,
  type DoorInput,
} from './art-world.js';
import type { ViewState } from './interpolation.js';

export type * from './art-shapes.js';
export type { SceneEffect } from './art-effects.js';
export { EFFECT_MS } from './art-effects.js';
export { isRunning, strideAt } from './art-characters.js';
export {
  countdownDigit,
  goFlashTick,
  LOBBY_QR,
  MINI_QR,
  type Box,
  type JoinInfo,
  type TextKit,
  type Translate,
} from './art-hud.js';

/**
 * Drawing order. Pools come after the characters: a character standing in its own liquid stands in it, as in the
 * mock. The HUD and overlays are on top of everything.
 */
export const LAYER_NAMES = [
  'background',
  'tiles',
  'devices',
  'movers',
  'gems',
  'doors',
  'characters',
  'pools',
  'effects',
  'hud',
  'overlays',
] as const;
export type LayerName = (typeof LAYER_NAMES)[number];

export interface Layer {
  readonly name: LayerName;
  readonly shapes: readonly Shape[];
  /**
   * The same array (by identity) on every frame while the level does not change: a renderer may cache it as a
   * bitmap and redraw it only when the identity or the canvas size changes.
   */
  readonly static: boolean;
}

export interface Scene {
  /** Virtual space in tiles. */
  readonly width: number;
  readonly height: number;
  /** Colour outside the virtual space (letterboxing). */
  readonly background: string;
  readonly layers: readonly Layer[];
}

/** The layers of a level that never change: built once per level. */
export interface StaticLayers {
  readonly level: Level;
  readonly background: Layer;
  readonly tiles: Layer;
}

export function staticLayers(level: Level): StaticLayers {
  return {
    level,
    background: { name: 'background', shapes: backgroundShapes(level), static: true },
    tiles: { name: 'tiles', shapes: tileShapes(level), static: true },
  };
}

export interface SceneInput {
  /** The interpolated state to draw; `null` before the first state arrives. */
  readonly view: ViewState | null;
  /** Local animation clock in ms (flicker, waves, bubbles, effects). */
  readonly timeMs: number;
  readonly effects: readonly SceneEffect[];
  readonly kit: TextKit;
  /** Hearts a player starts a level with (configuration `hearts`): the HUD shows the lost ones as empty. */
  readonly maxHearts: number;
  /** The room's join URL and code, when it has one: the lobby keeps room for the QR Code. */
  readonly join: JoinInfo | null;
  /** The small join QR Code is shown during play. */
  readonly miniQr: boolean;
}

const EMPTY: readonly Shape[] = [];
const BLANK: readonly Shape[] = [rect(0, 0, GRID_W, GRID_H, { fill: PALETTE.sky[1] })];

/** The age of an effect in [0, 1), or `null` when it has not started or is over. */
function progressOf(effect: SceneEffect, timeMs: number): number | null {
  const age = timeMs - effect.startMs;
  const duration = EFFECT_MS[effect.kind];
  return age < 0 || age >= duration ? null : age / duration;
}

/** The latest effect of a kind that has started, matching `test`. */
function startedAt<K extends SceneEffect['kind']>(
  effects: readonly SceneEffect[],
  kind: K,
  timeMs: number,
  test: (effect: Extract<SceneEffect, { kind: K }>) => boolean,
): number | null {
  let latest: number | null = null;
  for (const effect of effects) {
    if (effect.kind !== kind || effect.startMs > timeMs) continue;
    const typed = effect as Extract<SceneEffect, { kind: K }>;
    if (test(typed) && (latest === null || effect.startMs > latest)) latest = effect.startMs;
  }
  return latest;
}

function effectShapes(
  level: Level,
  view: ViewState,
  effects: readonly SceneEffect[],
  timeMs: number,
): Shape[] {
  const shapes: Shape[] = [];
  for (const effect of effects) {
    const progress = progressOf(effect, timeMs);
    if (progress === null) continue;
    switch (effect.kind) {
      case 'death': {
        // The body stays where it died until the respawn: the puff goes there.
        const body = view.characters[effect.element];
        shapes.push(
          deathPuff(
            body.x + 0.4,
            body.y + 0.75,
            effect.element,
            effect.cause,
            progress,
            effect.seed,
          ),
        );
        break;
      }
      case 'gem': {
        const gem = level.gems[effect.gemIndex];
        if (gem) {
          shapes.push(
            gemSparkle(gem.at[0] + 0.5, gem.at[1] + 0.5, effect.element, progress, effect.seed),
          );
        }
        break;
      }
      case 'door': {
        const [x, y] = level.doors[effect.element];
        shapes.push(doorBurst(x + 0.5, y, effect.element, progress, effect.seed));
        break;
      }
      case 'lever': {
        const device = level.devices[effect.deviceIndex];
        if (device) {
          const [x, y] = device.at;
          const knobX = x + 0.5 + Math.sin(effect.on ? 0.62 : -0.62) * 0.63;
          const knobY = y + 0.84 - Math.cos(0.62) * 0.63;
          shapes.push(leverClick(knobX, knobY, linkColor(effect.deviceIndex), progress));
        }
        break;
      }
    }
  }
  return shapes;
}

function characterShapes(view: ViewState, timeMs: number): Shape[] {
  const shapes: Shape[] = [];
  // Water first, so Fire's glow is on top where they overlap (they pass through each other).
  for (const element of ['water', 'fire'] as const satisfies readonly Element[]) {
    const character = view.characters[element];
    if (!character.alive) continue;
    const seat = view.roles[element];
    shapes.push(characterShape(element, character, timeMs, !seat?.online));
  }
  return shapes;
}

/** The scene of one frame. Without a state yet, or with a level the screen does not know, only what it can draw. */
export function buildScene(statics: StaticLayers | null, input: SceneInput): Scene {
  const { view, timeMs, effects } = input;
  const layer = (name: LayerName, shapes: readonly Shape[]): Layer => ({
    name,
    shapes,
    static: false,
  });
  const layers: Layer[] = [
    statics?.background ?? { name: 'background', shapes: BLANK, static: true },
    statics?.tiles ?? { name: 'tiles', shapes: EMPTY, static: true },
  ];
  const level = statics?.level ?? null;
  if (view && level) {
    const doors = {} as Record<Element, DoorInput>;
    for (const element of ['fire', 'water'] as const) {
      doors[element] = {
        open: view.doorsOpen[element],
        collected: view.characters[element].gems,
        openedAt: startedAt(effects, 'door', timeMs, (effect) => effect.element === element),
      };
    }
    layers.push(
      layer(
        'devices',
        deviceShapes(level, view.devices, timeMs, {
          leverSwingStart: (deviceIndex) =>
            startedAt(effects, 'lever', timeMs, (effect) => effect.deviceIndex === deviceIndex),
        }),
      ),
      layer('movers', moverShapes(level, view.movers, view.devices)),
      layer('gems', gemShapes(level, view.gems, timeMs)),
      layer(
        'doors',
        doorShapes(level, doors, timeMs, (collected, total) =>
          input.kit.t('firewater.hud.count', { collected, total }),
        ),
      ),
      layer('characters', characterShapes(view, timeMs)),
      layer('pools', poolShapes(level, timeMs)),
      layer('effects', effectShapes(level, view, effects, timeMs)),
    );
  } else {
    for (const name of [
      'devices',
      'movers',
      'gems',
      'doors',
      'characters',
      'pools',
      'effects',
    ] as const) {
      layers.push(layer(name, EMPTY));
    }
  }
  layers.push(
    layer(
      'hud',
      view
        ? hudShapes({
            view,
            level,
            kit: input.kit,
            maxHearts: input.maxHearts,
            timeMs,
            miniQr: input.miniQr,
          })
        : EMPTY,
    ),
    layer(
      'overlays',
      view
        ? overlayShapes({
            view,
            kit: input.kit,
            maxHearts: input.maxHearts,
            timeMs,
            join: input.join,
          })
        : EMPTY,
    ),
  );
  return { width: GRID_W, height: GRID_H, background: PALETTE.letterbox, layers };
}
