// The last panel: a target in each of thirteen tight rows, small holes everywhere (GDD §6).
import { panelFromRows } from './rows.js';

const FIVE = [100, 300, 500, 700, 900];
const FOUR = [200, 400, 600, 800];

export const finale = panelFromRows(
  26,
  [
    { y: 270, xs: FIVE, target: 700 },
    { y: 342, xs: FOUR, target: 200 },
    { y: 415, xs: FIVE, target: 900 },
    { y: 487, xs: [200, 400, 800], target: 400 },
    { y: 560, xs: [100, 700, 900], target: 100 },
    { y: 632, xs: FOUR, target: 600 },
    { y: 705, xs: [100, 300, 500, 900], target: 900 },
    { y: 777, xs: [200, 600, 800], target: 200 },
    { y: 850, xs: [100, 900], target: 900 },
    { y: 922, xs: FOUR, target: 400 },
    { y: 995, xs: FIVE, target: 900 },
    { y: 1067, xs: [400, 600, 800], target: 600 },
    { y: 1140, xs: FIVE, target: 100 },
  ],
  {
    bombs: [
      [600, 487],
      [500, 560],
      [400, 777],
      [800, 1140],
      [800, 705],
    ],
    barriers: [
      [300, 500, 625],
      [700, 640, 770],
      [200, 1000, 1140],
    ],
    movers: [[850, 300, 700]],
  },
);
