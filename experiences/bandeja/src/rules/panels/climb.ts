// Offset rows of four and three; a trap often sits right above the previous target (GDD §6).
import { panelFromRows } from './rows.js';

const FOUR = [130, 380, 630, 880];
const THREE = [255, 505, 755];

export const climb = panelFromRows(
  30,
  [
    { y: 300, xs: FOUR, target: 630 },
    { y: 405, xs: THREE, target: 255 },
    { y: 510, xs: FOUR, target: 880 },
    { y: 615, xs: [130], target: 130 },
    { y: 720, xs: FOUR, target: 380 },
    { y: 825, xs: THREE, target: 755 },
    { y: 930, xs: FOUR, target: 130 },
    { y: 1035, xs: [255, 505], target: 505 },
    { y: 1140, xs: FOUR, target: 880 },
  ],
  {
    bombs: [
      [380, 615],
      [505, 930],
      [880, 825],
    ],
    barriers: [
      [255, 485, 745],
      [755, 905, 1100],
    ],
    movers: [[615, 500, 870]],
  },
);
