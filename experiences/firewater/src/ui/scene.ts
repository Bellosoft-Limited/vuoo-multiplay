// The rendering seam (GDD §12). Pure: turns the level, the interpolated state, the local time and the running
// effects into a `Scene`: layers of plain shapes in a fixed virtual space, the 32 × 18-tile level inside its frame of
// wall (the big screen's `SCREEN_FRAME`; none in the editor). A `Renderer` only draws shapes, so the engine can be
// replaced without touching the game. The background and tiles of a level are built once (`staticLayers`) and
// handed over by identity on every frame, so a renderer may cache them as a bitmap.
import { type Element } from '../contracts.js';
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
import { group, PALETTE, rect, type Shape } from './art-shapes.js';
import {
  backgroundShapes,
  deviceShapes,
  doorShapes,
  framedSize,
  gemShapes,
  leverBall,
  linkColor,
  moverShapes,
  NO_FRAME,
  poolShapes,
  tileShapes,
  type DoorInput,
  type Frame,
} from './art-world.js';
import type { ViewState } from './interpolation.js';

export type * from './art-shapes.js';
export type { SceneEffect } from './art-effects.js';
export { EFFECT_MS } from './art-effects.js';
export { isRunning, strideAt } from './art-characters.js';
export { framedSize, NO_FRAME, type Frame } from './art-world.js';
export {
  countdownDigit,
  framedBox,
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

/**
 * The big screen's frame: a row of wall above the level, so the HUD sits on two rows of stone, and a column at each
 * side, which keeps the screen 16:9.
 */
export const SCREEN_FRAME: Frame = { top: 1, side: 1 };

/** The layers of a level that never change: built once per level, in the frame of the scene they go in. */
export interface StaticLayers {
  readonly level: Level;
  readonly background: Layer;
  readonly tiles: Layer;
}

export function staticLayers(level: Level, frame: Frame = NO_FRAME): StaticLayers {
  return {
    level,
    background: { name: 'background', shapes: backgroundShapes(level, frame), static: true },
    tiles: { name: 'tiles', shapes: tileShapes(level, frame), static: true },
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
  /** The frame the static layers were built in (`staticLayers`); none when left out. */
  readonly frame?: Frame;
}

const EMPTY: readonly Shape[] = [];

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
          const [ballX, ballY] = leverBall(device.at[0], device.at[1], effect.on);
          shapes.push(leverClick(ballX, ballY, linkColor(effect.deviceIndex), progress));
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
  const frame = input.frame ?? NO_FRAME;
  const { width, height } = framedSize(frame);
  const framed = frame.top !== 0 || frame.side !== 0;
  const layer = (name: LayerName, shapes: readonly Shape[]): Layer => ({
    name,
    shapes,
    static: false,
  });
  // Drawn in the level's space, moved into its frame.
  const inLevel = (name: LayerName, shapes: readonly Shape[]): Layer =>
    layer(name, framed && shapes.length > 0 ? [group(frame.side, frame.top, shapes)] : shapes);
  const layers: Layer[] = [
    statics?.background ??
      layer('background', [rect(0, 0, width, height, { fill: PALETTE.sky[1] })]),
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
      inLevel(
        'devices',
        deviceShapes(level, view.devices, timeMs, {
          leverSwingStart: (deviceIndex) =>
            startedAt(effects, 'lever', timeMs, (effect) => effect.deviceIndex === deviceIndex),
        }),
      ),
      inLevel('movers', moverShapes(level, view.movers, view.devices)),
      inLevel('gems', gemShapes(level, view.gems, timeMs)),
      inLevel(
        'doors',
        doorShapes(level, doors, timeMs, (collected, total) =>
          input.kit.t('firewater.hud.count', { collected, total }),
        ),
      ),
      inLevel('characters', characterShapes(view, timeMs)),
      inLevel('pools', poolShapes(level, timeMs)),
      inLevel('effects', effectShapes(level, view, effects, timeMs)),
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
            frame,
          })
        : EMPTY,
    ),
    inLevel(
      'overlays',
      view
        ? overlayShapes({
            view,
            kit: input.kit,
            maxHearts: input.maxHearts,
            timeMs,
            join: input.join,
            frame,
          })
        : EMPTY,
    ),
  );
  return { width, height, background: PALETTE.letterbox, layers };
}
