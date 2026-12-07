// The two sides of the bar (GDD §2): a colour and an icon each, shared by the phone and the big screen. The icon is the
// arrow of that end's handle on the bar, pointing into the panel, drawn with SVG DOM calls (ADR-0009: no HTML
// strings).
import type { Side } from '../contracts.js';
import { drawIcon } from './icons.js';

export interface SideColor {
  /** Background of the side's phone and accents on the big screen. */
  fill: string;
  /** Text on `fill`. */
  ink: string;
}

/** Orange and violet: equally bright on the dark panel, so neither side looks like the main one. */
export const SIDE_COLORS: Readonly<Record<Side, SideColor>> = {
  left: { fill: '#E8731A', ink: '#ffffff' },
  right: { fill: '#8B5CF6', ink: '#ffffff' },
};

/** A rounded triangle pointing right (left end) or left (right end), as the bar's handles do. */
const ARROWS: Readonly<Record<Side, string>> = {
  left: 'M18 12 L52 32 L18 52 Z',
  right: 'M46 12 L12 32 L46 52 Z',
};

/**
 * The side's arrow, 64 × 64 in its own coordinates, in the side's colour or in `color` (the phone draws it in ink on
 * the side's colour); size it with CSS. Decorative: the side is also in text.
 */
export function createSideIcon(
  doc: Document,
  side: Side,
  color = SIDE_COLORS[side].fill,
): SVGSVGElement {
  const svg = drawIcon(doc, [
    [
      'path',
      {
        d: ARROWS[side],
        fill: color,
        stroke: color,
        'stroke-width': '8',
        'stroke-linejoin': 'round',
      },
    ],
  ]);
  svg.dataset.side = side;
  return svg;
}
