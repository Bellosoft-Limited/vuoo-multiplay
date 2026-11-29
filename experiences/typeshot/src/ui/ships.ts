// Player ships and the palette shared by the phone and the big screen. Plain DOM and canvas, no framework.
import { PLAYER_COLORS } from '../rules/look.js';
import { SHIP_ART } from './ship-art.js';

/** Bright, rounded palette of the game screens. */
export const PALETTE = {
  green: '#58CC02',
  greenDark: '#58A700',
  greenLight: '#D7FFB8',
  blue: '#1CB0F6',
  blueDark: '#1899D6',
  blueLight: '#DDF4FF',
  red: '#FF4B4B',
  yellow: '#FFC800',
  orange: '#FF9600',
  text: '#4B4B4B',
  muted: '#777777',
  faint: '#AFAFAF',
  border: '#E5E5E5',
  snow: '#F7F7F7',
  white: '#FFFFFF',
} as const;

export const GAME_FONT = 'Nunito, system-ui, sans-serif';

export const colorOf = (index: number): string =>
  PLAYER_COLORS[index % PLAYER_COLORS.length] ?? PALETTE.blue;

function mix(hex: string, target: number, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const channel = (shift: number) =>
    Math.round(((n >> shift) & 255) * (1 - amount) + target * amount);
  return `#${[16, 8, 0].map((s) => channel(s).toString(16).padStart(2, '0')).join('')}`;
}

/** SVG of ship model `ship` painted with `color`. */
export function shipSvg(ship: number, color: string): string {
  const art = SHIP_ART[((ship % SHIP_ART.length) + SHIP_ART.length) % SHIP_ART.length];
  if (!art) return '';
  const tones = [mix(color, 255, 0.45), color, mix(color, 0, 0.38)];
  return art.tones.reduce(
    (svg, original, i) => svg.replace(new RegExp(original, 'gi'), tones[i] ?? color),
    art.svg,
  );
}

const urls = new Map<string, string>();

/** `data:` URL of the painted ship, for `<img>` and canvas images. */
export function shipUrl(ship: number, color: string): string {
  const key = `${String(ship)}|${color}`;
  let url = urls.get(key);
  if (!url) {
    url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(shipSvg(ship, color))}`;
    urls.set(key, url);
  }
  return url;
}

/** Image of the painted ship for a canvas, created in `doc`; check `complete` before drawing. */
export function shipImage(doc: Document, ship: number, color: string): HTMLImageElement {
  const image = doc.createElement('img');
  image.src = shipUrl(ship, color);
  return image;
}

export interface TileStyle {
  fill: string;
  border: string;
  /** Colour of the thick bottom edge. */
  foot: string;
}

export const TILE: TileStyle = {
  fill: PALETTE.white,
  border: PALETTE.border,
  foot: PALETTE.border,
};
export const TILE_TARGET: TileStyle = {
  fill: PALETTE.blueLight,
  border: PALETTE.blue,
  foot: PALETTE.blueDark,
};
export const TILE_HIT: TileStyle = {
  fill: PALETTE.greenLight,
  border: PALETTE.green,
  foot: PALETTE.greenDark,
};

/** Word tile: rounded rectangle with a border and a thicker bottom edge. */
export function drawTile(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  style: TileStyle,
  line: number,
): void {
  const r = h * 0.3;
  ctx.beginPath();
  ctx.roundRect(x, y + line * 1.6, w, h, r);
  ctx.fillStyle = style.foot;
  ctx.fill();
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = style.fill;
  ctx.fill();
  ctx.lineWidth = line;
  ctx.strokeStyle = style.border;
  ctx.stroke();
}
