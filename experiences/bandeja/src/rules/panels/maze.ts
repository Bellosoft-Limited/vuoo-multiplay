// Dense offset rows, eleven targets that cross the panel from the sixth on; with obstacles two moving holes and barriers close the short ways (GDD §6).
import { panelFromRows } from './rows.js';

const FOUR = [130, 380, 630, 880];
const THREE = [255, 505, 755];

export const maze = panelFromRows(
  28,
  [
    { y: 300, xs: FOUR, target: 380 },
    { y: 384, xs: THREE, target: 755 },
    { y: 468, xs: FOUR, target: 130 },
    { y: 552, xs: [630, 880], target: 630 },
    { y: 636, xs: THREE, target: 255 },
    { y: 720, xs: FOUR, target: 880 },
    { y: 804, xs: [130, 380, 630], target: 130 },
    { y: 888, xs: [880], target: 880 },
    { y: 972, xs: FOUR, target: 130 },
    { y: 1056, xs: [505, 755], target: 755 },
    { y: 1140, xs: FOUR, target: 380 },
  ],
  {
    bombs: [
      [505, 552],
      [755, 804],
      [380, 1056],
      [130, 1056],
    ],
    barriers: [
      [505, 714, 805],
      [255, 970, 1140],
    ],
    movers: [
      [552, 100, 380],
      [888, 300, 700],
    ],
  },
);
