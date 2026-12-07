// Dense traps, rows offset so a trap often sits right above the previous target; targets zig-zag (GDD §6).
import { panelFromRows } from './rows.js';

const FOUR = [130, 380, 630, 880];
const THREE = [255, 505, 755];

export const hard = panelFromRows(28, [
  { y: 300, xs: FOUR, target: 880 },
  { y: 390, xs: THREE, target: 255 },
  { y: 480, xs: FOUR, target: 630 },
  { y: 570, xs: THREE, target: 755 },
  { y: 660, xs: FOUR, target: 130 },
  { y: 750, xs: THREE, target: 505 },
  { y: 840, xs: FOUR, target: 880 },
  { y: 930, xs: THREE, target: 255 },
  { y: 1020, xs: FOUR, target: 630 },
  { y: 1110, xs: FOUR, target: 380 },
]);
