// Few, widely spaced traps; targets alternate sides (GDD §6).
import { panelFromRows } from './rows.js';

export const easy = panelFromRows(34, [
  { y: 340, xs: [250, 750], target: 750 },
  { y: 520, xs: [150, 500, 850], target: 150 },
  { y: 700, xs: [350, 750], target: 750 },
  { y: 880, xs: [200, 550, 900], target: 200 },
  { y: 1060, xs: [400, 800], target: 400 },
]);
