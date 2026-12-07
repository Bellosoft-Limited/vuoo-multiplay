// The two sides of the bar (GDD §2): a colour and an icon each, shared by the phone and the big screen. The icons
// are drawn with SVG DOM calls (ADR-0009: no HTML strings): a fox for the left end, a panda for the right.
import type { Side } from '../contracts.js';
import { drawIcon, type IconShape } from './icons.js';

export interface SideColor {
  /** Background of the side's phone and accents on the big screen. */
  fill: string;
  /** Text on `fill`. */
  ink: string;
}

export const SIDE_COLORS: Readonly<Record<Side, SideColor>> = {
  left: { fill: '#E8731A', ink: '#ffffff' },
  right: { fill: '#4A5A70', ink: '#ffffff' },
};

/** Fox: orange head with pointed ears, white cheeks, dark nose and eyes. */
const FOX: readonly IconShape[] = [
  ['path', { d: 'M10 8 L26 22 L14 30 Z', fill: '#E8731A' }],
  ['path', { d: 'M54 8 L38 22 L50 30 Z', fill: '#E8731A' }],
  ['path', { d: 'M13 13 L22 22 L15 26 Z', fill: '#3B1F0E' }],
  ['path', { d: 'M51 13 L42 22 L49 26 Z', fill: '#3B1F0E' }],
  ['path', { d: 'M8 26 Q32 6 56 26 Q52 46 32 58 Q12 46 8 26 Z', fill: '#E8731A' }],
  ['path', { d: 'M12 32 Q22 36 32 58 Q16 48 12 32 Z', fill: '#ffffff' }],
  ['path', { d: 'M52 32 Q42 36 32 58 Q48 48 52 32 Z', fill: '#ffffff' }],
  ['circle', { cx: '23', cy: '32', r: '3', fill: '#1A1A1A' }],
  ['circle', { cx: '41', cy: '32', r: '3', fill: '#1A1A1A' }],
  ['ellipse', { cx: '32', cy: '50', rx: '4', ry: '3', fill: '#1A1A1A' }],
];

/** Panda: white head, black ears and eye patches, dark nose. */
const PANDA: readonly IconShape[] = [
  ['circle', { cx: '15', cy: '15', r: '9', fill: '#1A1A1A' }],
  ['circle', { cx: '49', cy: '15', r: '9', fill: '#1A1A1A' }],
  [
    'circle',
    { cx: '32', cy: '35', r: '24', fill: '#ffffff', stroke: '#1A1A1A', 'stroke-width': '2' },
  ],
  [
    'ellipse',
    { cx: '22', cy: '33', rx: '6', ry: '8', fill: '#1A1A1A', transform: 'rotate(-20 22 33)' },
  ],
  [
    'ellipse',
    { cx: '42', cy: '33', rx: '6', ry: '8', fill: '#1A1A1A', transform: 'rotate(20 42 33)' },
  ],
  ['circle', { cx: '23', cy: '33', r: '2', fill: '#ffffff' }],
  ['circle', { cx: '41', cy: '33', r: '2', fill: '#ffffff' }],
  ['ellipse', { cx: '32', cy: '45', rx: '4', ry: '3', fill: '#1A1A1A' }],
];

/** The side's icon, 64 × 64 in its own coordinates; size it with CSS. Decorative: the side is also in text. */
export function createSideIcon(doc: Document, side: Side): SVGSVGElement {
  const svg = drawIcon(doc, side === 'left' ? FOX : PANDA);
  svg.dataset.side = side;
  return svg;
}
