// The only Renderer for now: the 2D canvas API (paths, circles, rounded rects, `setLineDash`, transforms), with no
// dependency. It scales the 1600 × 900 virtual space (or the scene's `view` of it) to fit the host with letterboxing,
// honours devicePixelRatio
// and caches runs of static layers (grass, track, bridges, scenery) as bitmaps, redrawn only when they change.
import type { Renderer } from './renderer.js';
import type { Layer, Scene, Shadow, Shape, Stroke, ViewRect } from './scene.js';

type Context2d = CanvasRenderingContext2D;

interface Fit {
  /** Canvas size in device pixels. */
  readonly width: number;
  readonly height: number;
  /** Device pixels per virtual pixel, and the letterbox offset in device pixels. */
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

interface CachedRun {
  readonly key: readonly (readonly Shape[])[];
  readonly fit: Fit;
  readonly canvas: HTMLCanvasElement;
}

function applyStroke(ctx: Context2d, stroke: Stroke): void {
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = stroke.cap ?? 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(stroke.dash ? [...stroke.dash] : []);
}

function roundedRect(ctx: Context2d, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Canvas shadows ignore the current transform: offset and blur are in device pixels, so they are scaled here from
 * virtual pixels by `scale` (device pixels per virtual pixel, devicePixelRatio included).
 */
function setShadow(ctx: Context2d, shadow: Shadow, scale: number): void {
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur * scale;
  ctx.shadowOffsetX = shadow.dx * scale;
  ctx.shadowOffsetY = shadow.dy * scale;
}

function clearShadow(ctx: Context2d): void {
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

/** Fills and strokes the current path; the shadow, if any, is cast once, by the first of the two. */
function paint(
  ctx: Context2d,
  shape: { fill?: string; stroke?: Stroke; shadow?: Shadow },
  scale: number,
): void {
  if (shape.shadow) setShadow(ctx, shape.shadow, scale);
  if (shape.fill) {
    ctx.fillStyle = shape.fill;
    ctx.fill();
    if (shape.shadow) clearShadow(ctx);
  }
  if (shape.stroke) {
    applyStroke(ctx, shape.stroke);
    ctx.stroke();
  }
  if (shape.shadow && !shape.fill) clearShadow(ctx);
}

export function drawShape(ctx: Context2d, shape: Shape, scale: number): void {
  switch (shape.kind) {
    case 'polyline': {
      const { points } = shape;
      if (points.length < 4) return;
      ctx.beginPath();
      ctx.moveTo(points[0] ?? 0, points[1] ?? 0);
      for (let i = 2; i < points.length; i += 2) {
        ctx.lineTo(points[i] ?? 0, points[i + 1] ?? 0);
      }
      if (shape.closed) ctx.closePath();
      paint(ctx, shape, scale);
      return;
    }
    case 'circle': {
      ctx.beginPath();
      ctx.arc(shape.x, shape.y, shape.r, 0, Math.PI * 2);
      paint(ctx, shape, scale);
      return;
    }
    case 'rect': {
      ctx.beginPath();
      if (shape.r) roundedRect(ctx, shape.x, shape.y, shape.w, shape.h, shape.r);
      else ctx.rect(shape.x, shape.y, shape.w, shape.h);
      paint(ctx, shape, scale);
      return;
    }
    case 'group': {
      ctx.save();
      ctx.translate(shape.x, shape.y);
      if (shape.angle) ctx.rotate(shape.angle);
      if (shape.alpha !== undefined) ctx.globalAlpha *= shape.alpha;
      for (const child of shape.children) drawShape(ctx, child, scale);
      ctx.restore();
      return;
    }
  }
}

function drawLayers(ctx: Context2d, layers: readonly Layer[], scale: number): void {
  for (const layer of layers) for (const shape of layer.shapes) drawShape(ctx, shape, scale);
}

/** Splits the layers into runs of consecutive static or dynamic layers, keeping their order. */
function runsOf(layers: readonly Layer[]): { static: boolean; layers: Layer[] }[] {
  const runs: { static: boolean; layers: Layer[] }[] = [];
  for (const layer of layers) {
    const last = runs.at(-1);
    if (last?.static === layer.static) last.layers.push(layer);
    else runs.push({ static: layer.static, layers: [layer] });
  }
  return runs;
}

/** The part of the space to fit: the scene's view, or the whole space when it has none (or an empty one). */
const viewOf = ({ view, width, height }: Scene): ViewRect =>
  view && view.width > 0 && view.height > 0 ? view : { x: 0, y: 0, width, height };

const sameKey = (a: readonly (readonly Shape[])[], b: readonly (readonly Shape[])[]) =>
  a.length === b.length && a.every((shapes, i) => shapes === b[i]);

export function createCanvas2dRenderer(doc: Document): Renderer {
  const canvas = doc.createElement('canvas');
  canvas.className = 'sa-canvas';
  let host: HTMLElement | null = null;
  let ctx: Context2d | null | undefined;
  let fit: Fit | null = null;
  let stale = true;
  let cache: CachedRun[] = [];

  function context(): Context2d | null {
    if (ctx !== undefined) return ctx;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      // Test DOMs (happy-dom) have no 2D context: drawing is skipped and the HUD still works.
      ctx = null;
    }
    return ctx;
  }

  function measure(scene: Scene): Fit {
    const dpr = doc.defaultView?.devicePixelRatio ?? 1;
    const cssWidth = Math.max(host?.clientWidth ?? 0, 1);
    const cssHeight = Math.max(host?.clientHeight ?? 0, 1);
    const width = Math.round(cssWidth * dpr);
    const height = Math.round(cssHeight * dpr);
    const view = viewOf(scene);
    const scale = Math.min(width / view.width, height / view.height);
    return {
      width,
      height,
      scale,
      offsetX: (width - view.width * scale) / 2 - view.x * scale,
      offsetY: (height - view.height * scale) / 2 - view.y * scale,
    };
  }

  function sameFit(a: Fit, b: Fit): boolean {
    return (
      a.width === b.width &&
      a.height === b.height &&
      a.scale === b.scale &&
      a.offsetX === b.offsetX &&
      a.offsetY === b.offsetY
    );
  }

  function cachedRun(index: number, layers: Layer[], current: Fit): HTMLCanvasElement | null {
    const key = layers.map((layer) => layer.shapes);
    const hit = cache[index];
    if (hit && sameFit(hit.fit, current) && sameKey(hit.key, key)) return hit.canvas;
    const bitmap = hit?.canvas ?? doc.createElement('canvas');
    bitmap.width = current.width;
    bitmap.height = current.height;
    let bitmapCtx: Context2d | null;
    try {
      bitmapCtx = bitmap.getContext('2d');
    } catch {
      bitmapCtx = null;
    }
    if (!bitmapCtx) return null;
    bitmapCtx.setTransform(1, 0, 0, 1, 0, 0);
    bitmapCtx.clearRect(0, 0, current.width, current.height);
    bitmapCtx.setTransform(current.scale, 0, 0, current.scale, current.offsetX, current.offsetY);
    drawLayers(bitmapCtx, layers, current.scale);
    cache[index] = { key, fit: current, canvas: bitmap };
    return bitmap;
  }

  return {
    mount(element) {
      host = element;
      element.append(canvas);
      stale = true;
    },
    draw(scene) {
      const ctx2d = context();
      if (!ctx2d || !host) return;
      const next = measure(scene);
      if (stale || !fit || !sameFit(fit, next)) {
        fit = next;
        stale = false;
        if (canvas.width !== next.width) canvas.width = next.width;
        if (canvas.height !== next.height) canvas.height = next.height;
      }
      const current = fit;
      ctx2d.setTransform(1, 0, 0, 1, 0, 0);
      ctx2d.globalAlpha = 1;
      ctx2d.fillStyle = scene.background;
      ctx2d.fillRect(0, 0, current.width, current.height);
      // Clip to the view, so shapes past its edge stay in the letterbox colour.
      const view = viewOf(scene);
      ctx2d.save();
      ctx2d.beginPath();
      ctx2d.rect(
        current.offsetX + view.x * current.scale,
        current.offsetY + view.y * current.scale,
        view.width * current.scale,
        view.height * current.scale,
      );
      ctx2d.clip();
      runsOf(scene.layers).forEach((run, index) => {
        if (run.static) {
          const bitmap = cachedRun(index, run.layers, current);
          if (bitmap) {
            ctx2d.setTransform(1, 0, 0, 1, 0, 0);
            ctx2d.drawImage(bitmap, 0, 0);
            return;
          }
        }
        ctx2d.setTransform(current.scale, 0, 0, current.scale, current.offsetX, current.offsetY);
        drawLayers(ctx2d, run.layers, current.scale);
      });
      ctx2d.restore();
    },
    resize() {
      stale = true;
    },
    destroy() {
      canvas.remove();
      cache = [];
      host = null;
      ctx = undefined;
    },
  };
}
