// The first panel: few targets, wide apart; one bomb and one barrier with obstacles on (GDD §6).
import { panelFromRows } from './rows.js';

export const warmup = panelFromRows(
  36,
  [
    { y: 380, xs: [300, 700], target: 700 },
    { y: 600, xs: [250, 750], target: 250 },
    { y: 820, xs: [500], target: 500 },
    { y: 1040, xs: [300, 700], target: 300 },
  ],
  {
    bombs: [[500, 470]],
    barriers: [[500, 620, 720]],
  },
);
