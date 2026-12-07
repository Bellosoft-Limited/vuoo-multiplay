// Plain shapes of the rendering seam (GDD §12), the builders the art modules use, the palette and deterministic
// pseudo-randomness. Coordinates are tiles of the fixed 32 × 18 virtual space (origin top left, y down); angles are
// radians. A `Renderer` only turns these shapes into pixels. Pure: no DOM, canvas or clock.

export interface GradientStop {
  readonly at: number;
  readonly color: string;
}

/** Linear gradient from (x0, y0) to (x1, y1), in the coordinates of the shape it fills. */
export interface LinearGradient {
  readonly kind: 'linear';
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly stops: readonly GradientStop[];
}

/** Radial gradient from the centre (x, y) out to radius `r`. */
export interface RadialGradient {
  readonly kind: 'radial';
  readonly x: number;
  readonly y: number;
  readonly r: number;
  readonly stops: readonly GradientStop[];
}

export type Paint = string | LinearGradient | RadialGradient;

export interface Stroke {
  readonly color: string;
  readonly width: number;
  /** Dash pattern in tiles; omitted for a solid line. */
  readonly dash?: readonly number[];
  readonly cap?: 'butt' | 'round' | 'square';
}

/** A soft halo around the shape (a canvas shadow without offset); `blur` in tiles. */
export interface Glow {
  readonly color: string;
  readonly blur: number;
}

interface Tagged {
  /** What the shape depicts (`character:fire`, `door:water:open`, …): for tests and debugging, never drawn. */
  readonly tag?: string;
}

export interface PaintStyle extends Tagged {
  readonly fill?: Paint;
  readonly stroke?: Stroke;
  /** Cast by the fill when there is one, otherwise by the stroke. */
  readonly glow?: Glow;
}

export interface RectShape extends PaintStyle {
  readonly kind: 'rect';
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Corner radius. */
  readonly r?: number;
}

export interface CircleShape extends PaintStyle {
  readonly kind: 'circle';
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

export interface EllipseShape extends PaintStyle {
  readonly kind: 'ellipse';
  readonly x: number;
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
  readonly angle?: number;
}

/**
 * One path command: move, line, quadratic and cubic curves, a clockwise arc (centre, radius, start and end angle)
 * and close.
 */
export type PathCommand =
  | readonly ['M', number, number]
  | readonly ['L', number, number]
  | readonly ['Q', number, number, number, number]
  | readonly ['C', number, number, number, number, number, number]
  | readonly ['A', number, number, number, number, number]
  | readonly ['Z'];

export interface PathShape extends PaintStyle {
  readonly kind: 'path';
  readonly commands: readonly PathCommand[];
}

export type TextAlign = 'left' | 'center' | 'right';

/** One line of text, vertically centred on `y`; `size` is the font size in tiles. */
export interface TextShape extends Tagged {
  readonly kind: 'text';
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly size: number;
  readonly weight: 600 | 700 | 800 | 900;
  readonly align: TextAlign;
  readonly fill: string;
  /** The renderer squeezes the line to fit this width, in tiles. */
  readonly maxWidth?: number;
  /** Drawn under the fill, for text over a busy background. */
  readonly outline?: Stroke;
  readonly glow?: Glow;
}

/** A clip box in the group's own frame. */
export interface ClipBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly r?: number;
}

/** Children drawn translated to (x, y), rotated by `angle`, scaled by `sx`/`sy`, at `alpha`, clipped to `clip`. */
export interface GroupShape extends Tagged {
  readonly kind: 'group';
  readonly x: number;
  readonly y: number;
  readonly angle?: number;
  readonly sx?: number;
  readonly sy?: number;
  readonly alpha?: number;
  readonly clip?: ClipBox;
  readonly children: readonly Shape[];
}

export type Shape = RectShape | CircleShape | EllipseShape | PathShape | TextShape | GroupShape;

// ---------------------------------------------------------------------------------------------------------------
// Builders.

export interface RectStyle extends PaintStyle {
  readonly r?: number;
}

export function rect(x: number, y: number, w: number, h: number, style: RectStyle): RectShape {
  return { kind: 'rect', x, y, w, h, ...style };
}

export function circle(x: number, y: number, r: number, style: PaintStyle): CircleShape {
  return { kind: 'circle', x, y, r, ...style };
}

export function ellipse(
  x: number,
  y: number,
  rx: number,
  ry: number,
  style: PaintStyle & { readonly angle?: number },
): EllipseShape {
  return { kind: 'ellipse', x, y, rx, ry, ...style };
}

export function path(commands: readonly PathCommand[], style: PaintStyle): PathShape {
  return { kind: 'path', commands, ...style };
}

/** A closed polygon through `points` (`[x0, y0, x1, y1, …]`). */
export function polygon(points: readonly number[], style: PaintStyle): PathShape {
  const commands: PathCommand[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    commands.push([i === 0 ? 'M' : 'L', points[i] ?? 0, points[i + 1] ?? 0]);
  }
  commands.push(['Z']);
  return path(commands, style);
}

/** An open line through `points` (`[x0, y0, x1, y1, …]`). */
export function line(points: readonly number[], stroke: Stroke, tag?: string): PathShape {
  const commands: PathCommand[] = [];
  for (let i = 0; i + 1 < points.length; i += 2) {
    commands.push([i === 0 ? 'M' : 'L', points[i] ?? 0, points[i + 1] ?? 0]);
  }
  return path(commands, tag === undefined ? { stroke } : { stroke, tag });
}

export interface TextStyle extends Tagged {
  readonly size: number;
  readonly fill: string;
  readonly weight?: TextShape['weight'];
  readonly align?: TextAlign;
  readonly maxWidth?: number;
  readonly outline?: Stroke;
  readonly glow?: Glow;
}

export function text(x: number, y: number, value: string, style: TextStyle): TextShape {
  return {
    kind: 'text',
    x,
    y,
    text: value,
    ...style,
    weight: style.weight ?? 800,
    align: style.align ?? 'center',
  };
}

export interface GroupOptions extends Tagged {
  readonly angle?: number;
  /** Uniform scale; `sx`/`sy` override it per axis. */
  readonly scale?: number;
  readonly sx?: number;
  readonly sy?: number;
  readonly alpha?: number;
  readonly clip?: ClipBox;
}

export function group(
  x: number,
  y: number,
  children: readonly Shape[],
  options: GroupOptions = {},
): GroupShape {
  const { scale, ...rest } = options;
  return {
    kind: 'group',
    x,
    y,
    ...rest,
    ...(scale === undefined ? {} : { sx: options.sx ?? scale, sy: options.sy ?? scale }),
    children,
  };
}

export function linear(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  stops: readonly (readonly [number, string])[],
): LinearGradient {
  return { kind: 'linear', x0, y0, x1, y1, stops: stops.map(([at, color]) => ({ at, color })) };
}

export function radial(
  x: number,
  y: number,
  r: number,
  stops: readonly (readonly [number, string])[],
): RadialGradient {
  return { kind: 'radial', x, y, r, stops: stops.map(([at, color]) => ({ at, color })) };
}

/** A four-pointed sparkle centred on (x, y). */
export function sparkle(x: number, y: number, size: number, style: PaintStyle): PathShape {
  const pinch = size * 0.18;
  return path(
    [
      ['M', x, y - size],
      ['Q', x + pinch, y - pinch, x + size, y],
      ['Q', x + pinch, y + pinch, x, y + size],
      ['Q', x - pinch, y + pinch, x - size, y],
      ['Q', x - pinch, y - pinch, x, y - size],
      ['Z'],
    ],
    style,
  );
}

/** A heart of width about `size`, centred on (x, y). */
export function heart(x: number, y: number, size: number, style: PaintStyle): GroupShape {
  return group(
    x,
    y,
    [
      path(
        [
          ['M', 0, 0.42],
          ['C', -0.18, 0.28, -0.5, 0.06, -0.5, -0.16],
          ['C', -0.5, -0.36, -0.34, -0.46, -0.2, -0.46],
          ['C', -0.1, -0.46, -0.03, -0.4, 0, -0.32],
          ['C', 0.03, -0.4, 0.1, -0.46, 0.2, -0.46],
          ['C', 0.34, -0.46, 0.5, -0.36, 0.5, -0.16],
          ['C', 0.5, 0.06, 0.18, 0.28, 0, 0.42],
          ['Z'],
        ],
        style,
      ),
    ],
    { scale: size },
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Palette: dark navy stone, warm Fire, cool Water (the CIAT-362 mock's mood; our own values).

export const PALETTE = {
  letterbox: '#090c1d',
  sky: ['#1d2449', '#141a37'],
  bricks: ['#1f2649', '#212a4f', '#1c2345'],
  mortar: '#171d3a',
  stoneMortar: '#2c3459',
  stone: ['#47527f', '#4b5685', '#434d7a'],
  stoneDeep: ['#3a436d', '#3d4672', '#373f68'],
  stoneTop: '#7e8bbf',
  stoneTopLight: '#b3bde6',
  stoneBottom: '#2b3256',
  ledge: '#5d6a9c',
  ledgeTop: '#9ea9d8',
  ledgeBottom: '#3c4570',
  fire: {
    outer: '#ff5a1f',
    outerTop: '#ffa23c',
    inner: '#ffe58a',
    innerBottom: '#ffb13d',
    glow: '#ff6a1f',
    ink: '#4a1405',
    mouth: '#7a240b',
    cheek: 'rgba(255,72,48,0.45)',
    gemTop: '#ff9a7a',
    gemBottom: '#c8162f',
    gemGlow: '#ff4d3a',
    light: '#ffc27a',
  },
  water: {
    outer: '#2f6fe8',
    outerTop: '#8fd8ff',
    inner: '#57a7ff',
    innerBottom: '#2f6fe8',
    glow: '#3fa0ff',
    ink: '#0b2350',
    mouth: '#0d2a66',
    cheek: 'rgba(255,128,176,0.38)',
    gemTop: '#e2f6ff',
    gemBottom: '#1f5fd6',
    gemGlow: '#3fa0ff',
    light: '#a8e2ff',
  },
  pool: {
    lava: {
      top: '#ffd35a',
      mid: '#ff7a1f',
      deep: '#d23a16',
      surface: '#ffe9a0',
      glow: 'rgba(255,106,32,0.9)',
      light: 'rgba(255,120,40,0.22)',
      bubble: '#ffe28a',
      crust: 'rgba(170,40,16,0.55)',
    },
    water: {
      top: '#9fe4ff',
      mid: '#3c9cff',
      deep: '#1d5fd8',
      surface: '#e6f8ff',
      glow: 'rgba(60,150,255,0.9)',
      light: 'rgba(70,160,255,0.2)',
      bubble: '#e6f8ff',
      crust: 'rgba(255,255,255,0.5)',
    },
    acid: {
      top: '#dcff7a',
      mid: '#72dc32',
      deep: '#2f9a2a',
      surface: '#f1ffc0',
      glow: 'rgba(120,230,60,0.9)',
      light: 'rgba(120,230,60,0.2)',
      bubble: '#e9ffb0',
      crust: 'rgba(30,110,30,0.5)',
    },
  },
  metal: '#7c859f',
  metalLight: '#c9cfdf',
  metalDark: '#4e5672',
  platform: '#f2b632',
  platformStripe: '#d58a16',
  platformTop: '#ffe08a',
  platformBottom: '#b06c0d',
  gate: '#343c62',
  gateBar: '#aab3cc',
  path: 'rgba(255,226,140,0.5)',
  door: {
    frame: '#5d4f9a',
    frameLight: '#a495ec',
    frameDark: '#3e3470',
    inside: '#0c1030',
    panel: '#2a2f5a',
    panelLine: '#1a1f42',
  },
  /** One colour per device, in level order: a device and the movers it drives share it. */
  links: ['#ff6fae', '#ffd23f', '#4ee6c2', '#b48cff', '#9be86b', '#f4f6ff'],
  ui: {
    veil: 'rgba(7,10,26,0.6)',
    panel: 'rgba(12,16,40,0.86)',
    card: 'rgba(16,21,50,0.95)',
    line: 'rgba(255,255,255,0.12)',
    row: 'rgba(255,255,255,0.06)',
    text: '#f4f6ff',
    muted: '#aab3d6',
    gold: '#ffd166',
    danger: '#ff7b6b',
    timer: ['#ffcf5a', '#ff9a2a'],
    timerLow: ['#ff8a7a', '#ff3b3b'],
    track: 'rgba(255,255,255,0.14)',
    heart: '#ff4d6d',
    heartEmpty: 'rgba(255,255,255,0.16)',
    shadow: 'rgba(0,0,0,0.55)',
    outline: 'rgba(8,10,28,0.92)',
  },
} as const;

/** `#rrggbb` with an alpha, as `rgba(…)`. */
export function withAlpha(hex: string, alpha: number): string {
  const value = Number.parseInt(hex.slice(1, 7), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r},${g},${b},${Math.round(Math.min(Math.max(alpha, 0), 1) * 1000) / 1000})`;
}

// ---------------------------------------------------------------------------------------------------------------
// Deterministic pseudo-randomness (scenery texture, particles): the same input gives the same picture everywhere.

/** FNV-1a over a string. */
export function hashString(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Mixes integers into a 32-bit hash (cell coordinates, indices). */
export function hashInts(...values: readonly number[]): number {
  let hash = 0x811c9dc5;
  for (const value of values) {
    hash ^= value & 0xffffffff;
    hash = Math.imul(hash, 0x01000193) >>> 0;
    hash ^= hash >>> 13;
  }
  return hash >>> 0;
}

/** A hash as a number in [0, 1). */
export function unit(hash: number): number {
  return (hash >>> 0) / 4294967296;
}

/** Mulberry32: small, fast and identical on every JavaScript engine. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let r = Math.imul(state ^ (state >>> 15), 1 | state);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** The fractional part, always in [0, 1). */
export const fract = (value: number): number => value - Math.floor(value);

export const easeOut = (t: number): number => 1 - (1 - clamp(t, 0, 1)) ** 3;
