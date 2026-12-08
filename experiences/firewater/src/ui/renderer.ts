// The Renderer seam (GDD §12): anything that can draw a `Scene`. The game builds scenes; a renderer only turns shapes
// into pixels, so another engine could replace the 2D canvas without touching the game (a library needs an ADR).
import type { Scene } from './scene.js';

export interface Renderer {
  /** Adds the drawing surface to `host`; it fills the host and scales the virtual space to fit. */
  mount(host: HTMLElement): void;
  draw(scene: Scene): void;
  /** Re-reads the host size (and device pixel ratio) before the next draw. */
  resize(): void;
  /** Removes the surface and releases what the renderer holds. */
  destroy(): void;
}

/** Where the virtual space lands in a host of `width` × `height`: scaled to fit, centred, letterboxed. */
export interface Fit {
  /** Host pixels per tile. */
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

export function fitSpace(
  width: number,
  height: number,
  spaceWidth: number,
  spaceHeight: number,
): Fit {
  const scale = Math.max(Math.min(width / spaceWidth, height / spaceHeight), 0);
  return {
    scale,
    offsetX: (width - spaceWidth * scale) / 2,
    offsetY: (height - spaceHeight * scale) / 2,
  };
}
