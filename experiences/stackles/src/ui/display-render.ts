// Canvas 2D renderer for the Display (grey-box stage: terrain and objects are plain shapes, players are
// coloured blocks with their number). Pure drawing from a sample and the level data: no DOM lookups,
// no state, so it can be tested and screenshotted outside the app.
import { PLAYER_H, PLAYER_W, STAR_SIZE, type LevelData } from '../rules/level.js';
import { colorOf } from './controller-model.js';
import type { Sample, SampleBody } from './display-model.js';

const COLORS = {
  background: '#F5F6F8',
  terrain: '#C9CED6',
  terrainTop: '#DDE1E6',
  terrainShade: '#AEB3BA',
  crate: '#C99A6B',
  crateShade: '#A87A4E',
  gate: '#AEB3BA',
  gateOpen: '#FFF3C9',
  ink: '#3E434A',
  white: '#FFFFFF',
  star: '#FFB800',
  starShade: '#D98F00',
} as const;

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawStack(ctx: CanvasRenderingContext2D, body: SampleBody, s: number): void {
  const colors = colorOf(body.id);
  const w = PLAYER_W * s;
  const h = PLAYER_H * s;
  ctx.save();
  if (body.ghost) ctx.globalAlpha = 0.35;
  const x = body.x * s;
  const y = body.y * s;
  ctx.fillStyle = colors.shade;
  roundedRect(ctx, x, y + h * 0.07, w, h, h * 0.28);
  ctx.fill();
  ctx.fillStyle = colors.face;
  roundedRect(ctx, x, y, w, h, h * 0.28);
  ctx.fill();
  // Eyes look where the player is heading.
  const eyeY = y + h * 0.32;
  for (const eyeX of [x + w * 0.32, x + w * 0.68]) {
    ctx.fillStyle = COLORS.white;
    ctx.beginPath();
    ctx.arc(eyeX, eyeY, w * 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = COLORS.ink;
    ctx.beginPath();
    ctx.arc(eyeX + body.d * w * 0.04, eyeY + w * 0.01, w * 0.075, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = COLORS.ink;
  ctx.font = `800 ${String(Math.round(h * 0.34))}px Nunito, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(body.id), x + w / 2, y + h * 0.76);
  ctx.restore();
}

function drawCrate(
  ctx: CanvasRenderingContext2D,
  body: SampleBody,
  level: LevelData,
  s: number,
): void {
  const spec = level.crates[body.id - 100];
  if (!spec) return;
  const x = body.x * s;
  const y = body.y * s;
  const w = spec.w * s;
  const h = spec.h * s;
  ctx.fillStyle = COLORS.crateShade;
  roundedRect(ctx, x, y + h * 0.07, w, h, h * 0.16);
  ctx.fill();
  ctx.fillStyle = COLORS.crate;
  roundedRect(ctx, x, y, w, h, h * 0.16);
  ctx.fill();
  ctx.fillStyle = COLORS.ink;
  ctx.font = `800 ${String(Math.round(h * 0.5))}px Nunito, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(spec.weight), x + w / 2, y + h / 2);
}

function drawStar(ctx: CanvasRenderingContext2D, sample: Sample, s: number): void {
  const cx = (sample.star.x + STAR_SIZE / 2) * s;
  const cy = (sample.star.y + STAR_SIZE / 2) * s;
  const outer = STAR_SIZE * s * 0.55;
  const inner = outer * 0.5;
  for (const [offset, color] of [
    [outer * 0.12, COLORS.starShade],
    [0, COLORS.star],
  ] as const) {
    ctx.fillStyle = color;
    ctx.strokeStyle = color;
    ctx.lineJoin = 'round';
    ctx.lineWidth = outer * 0.3;
    ctx.beginPath();
    for (let i = 0; i < 10; i += 1) {
      const radius = i % 2 === 0 ? outer : inner;
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = cx + Math.cos(angle) * radius;
      const py = cy + offset + Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

/**
 * Draws one frame: `level.viewWidth` tiles of width, scrolled by the camera, scaled to fit the canvas and
 * aligned to the bottom.
 */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  sample: Sample | null,
  level: LevelData,
  width: number,
  height: number,
): void {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, width, height);
  if (!sample) return;
  // The window is 16:9 and shows the bottom of the level; the camera only scrolls horizontally for now.
  const viewHeight = Math.min((level.viewWidth * 9) / 16, level.height);
  const scale = Math.min(width / level.viewWidth, height / viewHeight);
  const left = (width - level.viewWidth * scale) / 2;
  const top = height - level.height * scale;
  ctx.save();
  ctx.translate(left, top);
  ctx.beginPath();
  ctx.rect(0, (level.height - viewHeight) * scale, level.viewWidth * scale, viewHeight * scale);
  ctx.clip();
  ctx.translate(-sample.cam * scale, 0);

  for (const rect of level.solids) {
    const x = rect.x * scale;
    const y = rect.y * scale;
    const w = rect.w * scale;
    const h = rect.h * scale;
    ctx.fillStyle = COLORS.terrainShade;
    roundedRect(ctx, x, y + scale * 0.1, w, h, scale * 0.22);
    ctx.fill();
    ctx.fillStyle = COLORS.terrain;
    roundedRect(ctx, x, y, w, h, scale * 0.22);
    ctx.fill();
    ctx.fillStyle = COLORS.terrainTop;
    roundedRect(
      ctx,
      x + scale * 0.12,
      y + scale * 0.08,
      Math.max(w - scale * 0.24, 0),
      scale * 0.18,
      scale * 0.09,
    );
    ctx.fill();
  }

  const gate = level.gate;
  ctx.fillStyle = sample.open ? COLORS.gateOpen : COLORS.gate;
  roundedRect(ctx, gate.x * scale, gate.y * scale, gate.w * scale, gate.h * scale, scale * 0.3);
  ctx.fill();

  if (!sample.open) drawStar(ctx, sample, scale);
  for (const body of sample.bodies) {
    if (body.id >= 100) drawCrate(ctx, body, level, scale);
  }
  for (const body of sample.bodies) {
    if (body.id < 100 && !body.entered) drawStack(ctx, body, scale);
  }
  ctx.restore();
}
