// The only Renderer for now: the 2D canvas API, with no dependency. It scales the scene to fit the host with
// letterboxing and honours devicePixelRatio. The panel has a few dozen shapes, so it is redrawn whole every frame.
import type { Renderer } from './renderer.js';
import type { RadialFill, Scene, Shape, Stroke } from './scene.js';

type Context2d = CanvasRenderingContext2D;

interface Fit {
  /** Canvas size in device pixels. */
  readonly width: number;
  readonly height: number;
  /** Device pixels per scene pixel, and the letterbox offset in device pixels. */
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
}

const FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

function applyStroke(ctx: Context2d, stroke: Stroke): void {
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = stroke.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(stroke.dash ? [...stroke.dash] : []);
}

function gradient(ctx: Context2d, fill: RadialFill): CanvasGradient {
  const made = ctx.createRadialGradient(fill.x0, fill.y0, fill.r0, fill.x1, fill.y1, fill.r1);
  for (const [offset, color] of fill.stops) made.addColorStop(offset, color);
  return made;
}

function paint(ctx: Context2d, shape: { fill?: string | RadialFill; stroke?: Stroke }): void {
  if (shape.fill) {
    ctx.fillStyle = typeof shape.fill === 'string' ? shape.fill : gradient(ctx, shape.fill);
    ctx.fill();
  }
  if (shape.stroke) {
    applyStroke(ctx, shape.stroke);
    ctx.stroke();
  }
}

export function drawShape(ctx: Context2d, shape: Shape): void {
  switch (shape.kind) {
    case 'circle':
      ctx.beginPath();
      ctx.arc(shape.x, shape.y, shape.r, 0, Math.PI * 2);
      paint(ctx, shape);
      return;
    case 'rect':
      ctx.beginPath();
      ctx.rect(shape.x, shape.y, shape.w, shape.h);
      paint(ctx, shape);
      return;
    case 'polyline': {
      const { points } = shape;
      if (points.length < 4) return;
      ctx.beginPath();
      ctx.moveTo(points[0] ?? 0, points[1] ?? 0);
      for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i] ?? 0, points[i + 1] ?? 0);
      if (shape.closed) ctx.closePath();
      paint(ctx, shape);
      return;
    }
    case 'text': {
      ctx.font = `900 ${String(shape.size)}px ${FONT}`;
      ctx.textAlign = 'center';
      // Centred on its ink, not on the font's em box ('middle'), which leaves digits off-centre in a hole.
      ctx.textBaseline = 'alphabetic';
      const metrics = ctx.measureText(shape.text);
      const y = shape.y + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
      if (shape.outline) {
        applyStroke(ctx, shape.outline);
        ctx.strokeText(shape.text, shape.x, y);
      }
      ctx.fillStyle = shape.color;
      ctx.fillText(shape.text, shape.x, y);
      return;
    }
    case 'group':
      ctx.save();
      ctx.globalAlpha *= shape.alpha;
      if (shape.dx || shape.dy) ctx.translate(shape.dx ?? 0, shape.dy ?? 0);
      for (const child of shape.children) drawShape(ctx, child);
      ctx.restore();
      return;
  }
}

export function createCanvas2dRenderer(doc: Document): Renderer {
  const canvas = doc.createElement('canvas');
  canvas.className = 'bdj-canvas';
  let host: HTMLElement | null = null;
  let ctx: Context2d | null | undefined;
  let fit: Fit | null = null;
  let stale = true;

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
    const width = Math.round(Math.max(host?.clientWidth ?? 0, 1) * dpr);
    const height = Math.round(Math.max(host?.clientHeight ?? 0, 1) * dpr);
    const scale = Math.min(width / scene.width, height / scene.height);
    return {
      width,
      height,
      scale,
      offsetX: (width - scene.width * scale) / 2,
      offsetY: (height - scene.height * scale) / 2,
    };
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
      if (stale || !fit) {
        fit = measure(scene);
        stale = false;
        if (canvas.width !== fit.width) canvas.width = fit.width;
        if (canvas.height !== fit.height) canvas.height = fit.height;
      }
      const current = fit;
      ctx2d.setTransform(1, 0, 0, 1, 0, 0);
      ctx2d.globalAlpha = 1;
      ctx2d.fillStyle = scene.background;
      ctx2d.fillRect(0, 0, current.width, current.height);
      ctx2d.save();
      ctx2d.setTransform(current.scale, 0, 0, current.scale, current.offsetX, current.offsetY);
      // Clip to the scene, so shapes past its edge stay in the letterbox colour.
      ctx2d.beginPath();
      ctx2d.rect(0, 0, scene.width, scene.height);
      ctx2d.clip();
      for (const shape of scene.shapes) drawShape(ctx2d, shape);
      ctx2d.restore();
    },
    resize() {
      stale = true;
    },
    destroy() {
      canvas.remove();
      host = null;
      ctx = undefined;
      fit = null;
    },
  };
}
