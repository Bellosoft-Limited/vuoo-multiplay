// Targets swap sides on every row, across rows of three and two; with obstacles a broken wall splits the panel down the middle (GDD §6).
import { panelFromRows } from './rows.js';

export const zigzag = panelFromRows(
  32,
  [
    { y: 320, xs: [200, 500, 800], target: 800 },
    { y: 450, xs: [350, 650], target: 350 },
    { y: 580, xs: [150, 500, 850], target: 850 },
    { y: 780, xs: [300, 700], target: 300 },
    { y: 910, xs: [150, 500, 850], target: 850 },
    { y: 1040, xs: [300, 700], target: 300 },
    { y: 1140, xs: [150, 500, 850], target: 850 },
  ],
  {
    bombs: [
      [500, 1040],
      [150, 450],
    ],
    barriers: [
      [500, 405, 495],
      [500, 670, 820],
    ],
    movers: [[680, 600, 900]],
  },
);
