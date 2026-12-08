// The only Renderer for now: the 2D canvas API (paths, arcs, gradients, shadows as glows, clipping, text), with no
// dependency. It scales the 32 × 18-tile virtual space to fit the host with letterboxing, honours devicePixelRatio
// and caches runs of static layers (background and tiles) as a bitmap, redrawn only when they or the size change.
import { fitSpace, type Renderer } from './renderer.js';
import type { Glow, Layer, Paint, PaintStyle, PathCommand, Scene, Shape, Stroke } from './scene.js';

type Context2d = CanvasRenderingContext2D;

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
/**
 * Text is laid out this many times larger inside a frame scaled down as much: font sizes are in tiles (often under
 * one unit), and browsers render tiny font sizes badly.
 */
const TEXT_SCALE = 64;

interface DeviceFit {
  /** Canvas size in device pixels. */
  readonly width: number;
  readonly height: number;
  /** Device pixels per tile, and the letterbox offset in device pixels. */
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

interface CachedRun {
  readonly key: readonly (readonly Shape[])[];
  readonly fit: DeviceFit;
  readonly canvas: HTMLCanvasElement;
}

function applyStroke(ctx: Context2d, stroke: Stroke): void {
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = stroke.cap ?? 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(stroke.dash ? [...stroke.dash] : []);
}

function makePaint(ctx: Context2d, paint: Paint): string | CanvasGradient {
  if (typeof paint === 'string') return paint;
  const gradient =
    paint.kind === 'linear'
      ? ctx.createLinearGradient(paint.x0, paint.y0, paint.x1, paint.y1)
      : ctx.createRadialGradient(paint.x, paint.y, 0, paint.x, paint.y, Math.max(paint.r, 1e-6));
  for (const stop of paint.stops) {
    gradient.addColorStop(Math.min(Math.max(stop.at, 0), 1), stop.color);
  }
  return gradient;
}

/** Canvas shadows ignore the transform: the blur is in device pixels, so it is scaled here from tiles. */
function setGlow(ctx: Context2d, glow: Glow, scale: number): void {
  ctx.shadowColor = glow.color;
  ctx.shadowBlur = glow.blur * scale;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

function clearGlow(ctx: Context2d): void {
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.shadowBlur = 0;
}

/** Fills and strokes the current path; the glow, if any, is cast once, by the first of the two. */
function paint(ctx: Context2d, style: PaintStyle, scale: number): void {
  if (style.glow) setGlow(ctx, style.glow, scale);
  if (style.fill !== undefined) {
    ctx.fillStyle = makePaint(ctx, style.fill);
    ctx.fill();
    if (style.glow) clearGlow(ctx);
  }
  if (style.stroke) {
    applyStroke(ctx, style.stroke);
    ctx.stroke();
  }
  if (style.glow && style.fill === undefined) clearGlow(ctx);
}

function roundedRect(ctx: Context2d, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  if (radius === 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function tracePath(ctx: Context2d, commands: readonly PathCommand[]): void {
  ctx.beginPath();
  for (const command of commands) {
    switch (command[0]) {
      case 'M':
        ctx.moveTo(command[1], command[2]);
        break;
      case 'L':
        ctx.lineTo(command[1], command[2]);
        break;
      case 'Q':
        ctx.quadraticCurveTo(command[1], command[2], command[3], command[4]);
        break;
      case 'C':
        ctx.bezierCurveTo(command[1], command[2], command[3], command[4], command[5], command[6]);
        break;
      case 'A':
        ctx.arc(command[1], command[2], command[3], command[4], command[5]);
        break;
      case 'Z':
        ctx.closePath();
        break;
    }
  }
}

/** Draws one shape; `scale` is device pixels per unit of the current frame (for glows). */
export function drawShape(ctx: Context2d, shape: Shape, scale: number): void {
  switch (shape.kind) {
    case 'rect':
      ctx.beginPath();
      roundedRect(ctx, shape.x, shape.y, shape.w, shape.h, shape.r ?? 0);
      paint(ctx, shape, scale);
      return;
    case 'circle':
      ctx.beginPath();
      ctx.arc(shape.x, shape.y, Math.max(shape.r, 0), 0, Math.PI * 2);
      paint(ctx, shape, scale);
      return;
    case 'ellipse':
      ctx.beginPath();
      ctx.ellipse(
        shape.x,
        shape.y,
        Math.max(shape.rx, 0),
        Math.max(shape.ry, 0),
        shape.angle ?? 0,
        0,
        Math.PI * 2,
      );
      paint(ctx, shape, scale);
      return;
    case 'path':
      tracePath(ctx, shape.commands);
      paint(ctx, shape, scale);
      return;
    case 'text': {
      ctx.save();
      ctx.scale(1 / TEXT_SCALE, 1 / TEXT_SCALE);
      ctx.font = `${shape.weight} ${shape.size * TEXT_SCALE}px ${FONT}`;
      ctx.textAlign = shape.align;
      ctx.textBaseline = 'middle';
      const x = shape.x * TEXT_SCALE;
      const y = shape.y * TEXT_SCALE;
      const maxWidth = shape.maxWidth === undefined ? undefined : shape.maxWidth * TEXT_SCALE;
      if (shape.outline) {
        applyStroke(ctx, { ...shape.outline, width: shape.outline.width * TEXT_SCALE });
        if (maxWidth === undefined) ctx.strokeText(shape.text, x, y);
        else ctx.strokeText(shape.text, x, y, maxWidth);
      }
      if (shape.glow) setGlow(ctx, shape.glow, scale);
      ctx.fillStyle = shape.fill;
      if (maxWidth === undefined) ctx.fillText(shape.text, x, y);
      else ctx.fillText(shape.text, x, y, maxWidth);
      if (shape.glow) clearGlow(ctx);
      ctx.restore();
      return;
    }
    case 'group': {
      ctx.save();
      ctx.translate(shape.x, shape.y);
      if (shape.angle) ctx.rotate(shape.angle);
      const sx = shape.sx ?? 1;
      const sy = shape.sy ?? 1;
      if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
      if (shape.alpha !== undefined) ctx.globalAlpha *= shape.alpha;
      if (shape.clip) {
        const { clip } = shape;
        ctx.beginPath();
        roundedRect(ctx, clip.x, clip.y, clip.w, clip.h, clip.r ?? 0);
        ctx.clip();
      }
      const inner = scale * Math.max(Math.abs(sx), Math.abs(sy));
      for (const child of shape.children) drawShape(ctx, child, inner);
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

const sameKey = (a: readonly (readonly Shape[])[], b: readonly (readonly Shape[])[]) =>
  a.length === b.length && a.every((shapes, i) => shapes === b[i]);

const sameFit = (a: DeviceFit, b: DeviceFit) =>
  a.width === b.width && a.height === b.height && a.scale === b.scale;

export function createCanvas2dRenderer(doc: Document): Renderer {
  const canvas = doc.createElement('canvas');
  canvas.className = 'fw-canvas';
  let host: HTMLElement | null = null;
  let ctx: Context2d | null | undefined;
  let fit: DeviceFit | null = null;
  let stale = true;
  let cache: CachedRun[] = [];

  function context(): Context2d | null {
    if (ctx !== undefined) return ctx;
    try {
      ctx = canvas.getContext('2d');
    } catch {
      // Test DOMs (happy-dom) have no 2D context: drawing is skipped and the rest of the screen still works.
      ctx = null;
    }
    return ctx;
  }

  function measure(scene: Scene): DeviceFit {
    const dpr = doc.defaultView?.devicePixelRatio ?? 1;
    const width = Math.round(Math.max(host?.clientWidth ?? 0, 1) * dpr);
    const height = Math.round(Math.max(host?.clientHeight ?? 0, 1) * dpr);
    return { width, height, ...fitSpace(width, height, scene.width, scene.height) };
  }

  function cachedRun(index: number, layers: Layer[], current: DeviceFit): HTMLCanvasElement | null {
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
      // Clip to the virtual space, so shapes past its edge stay in the letterbox colour.
      ctx2d.save();
      ctx2d.beginPath();
      ctx2d.rect(
        current.offsetX,
        current.offsetY,
        scene.width * current.scale,
        scene.height * current.scale,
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
