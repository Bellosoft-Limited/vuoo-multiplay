// A mix of traps between rising targets, as in the mockup (GDD §6).
import { panelFromRows } from './rows.js';

export const classic = panelFromRows(30, [
  { y: 320, xs: [180, 480, 780], target: 780 },
  { y: 440, xs: [300, 620, 900], target: 300 },
  { y: 560, xs: [150, 450, 750], target: 750 },
  { y: 680, xs: [250, 550, 850], target: 250 },
  { y: 800, xs: [180, 480, 780], target: 480 },
  { y: 920, xs: [300, 620, 900], target: 900 },
  { y: 1040, xs: [150, 450, 750], target: 150 },
  { y: 1130, xs: [350, 650, 950], target: 650 },
]);
