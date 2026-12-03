// Lane colours (GDD §2): one per lane, from the Okabe-Ito colour-blind-safe palette. The phone uses the colour as its
// background, the Display as the car body and the swatches. Text colour and outline are picked for contrast.
import type { SuperautoramaKey } from '../catalogs.js';

export interface LaneColor {
  /** Car body, swatch and phone background. */
  readonly fill: string;
  /** Readable text on `fill` (WCAG contrast at least 4.5:1). */
  readonly ink: string;
  /** Thin car outline that separates the body from asphalt, grass and kerbs. */
  readonly outline: string;
  /** Colour name shown to players. */
  readonly nameKey: SuperautoramaKey;
}

const DARK_INK = '#14161a';
const LIGHT_INK = '#ffffff';

export const LANE_COLORS: readonly LaneColor[] = [
  {
    fill: '#D55E00',
    ink: DARK_INK,
    outline: 'rgba(255,255,255,0.75)',
    nameKey: 'superautorama.color.orange',
  },
  {
    fill: '#0072B2',
    ink: LIGHT_INK,
    outline: 'rgba(255,255,255,0.8)',
    nameKey: 'superautorama.color.blue',
  },
  {
    fill: '#F0E442',
    ink: DARK_INK,
    outline: 'rgba(0,0,0,0.5)',
    nameKey: 'superautorama.color.yellow',
  },
  {
    fill: '#CC79A7',
    ink: DARK_INK,
    outline: 'rgba(255,255,255,0.75)',
    nameKey: 'superautorama.color.pink',
  },
  {
    fill: '#F5F5F5',
    ink: DARK_INK,
    outline: 'rgba(0,0,0,0.5)',
    nameKey: 'superautorama.color.white',
  },
];

/** Colour of a 0-based lane; lanes beyond the palette wrap (the schema allows at most five). */
export function laneColor(lane: number): LaneColor {
  const index = ((Math.trunc(lane) % LANE_COLORS.length) + LANE_COLORS.length) % LANE_COLORS.length;
  return LANE_COLORS[index] ?? (LANE_COLORS[0] as LaneColor);
}
