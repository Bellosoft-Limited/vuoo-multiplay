// The Renderer seam (GDD §12): anything that can draw a `Scene`. The game builds scenes; a renderer only turns
// shapes into pixels, so p5.js, Pixi or WebGL could replace the 2D canvas without touching the game.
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
