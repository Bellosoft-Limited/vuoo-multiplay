// Few, widely spaced traps, one between the last two targets; targets alternate sides (GDD §6).
import { panelFromRows } from './rows.js';

export const stroll = panelFromRows(
  34,
  [
    { y: 340, xs: [250, 750], target: 750 },
    { y: 520, xs: [150, 500, 850], target: 150 },
    { y: 700, xs: [350, 750], target: 750 },
    { y: 880, xs: [200, 550, 900], target: 200 },
    { y: 970, xs: [300] },
    { y: 1060, xs: [400, 800], target: 400 },
  ],
  {
    bombs: [
      [500, 610],
      [600, 1010],
    ],
    barriers: [[700, 790, 990]],
    movers: [[430, 350, 650]],
  },
);
