// Presets are written as rows of holes, bottom to top, so a layout reads like the panel it draws.
import type { BarrierTuple, HoleTuple, MoverTuple, PanelSpec } from '../panel.js';

export interface PanelRow {
  /** Height of every hole of the row. */
  y: number;
  /** Horizontal positions, left to right. */
  xs: readonly number[];
  /** `x` of the row's target, one of `xs`; rows are listed in the order their targets light up. */
  target?: number;
}

/** The obstacles of a preset (GDD §6, "Obstacles"), played only with `obstacles` on. */
export interface PanelObstacles {
  bombs?: readonly HoleTuple[];
  barriers?: readonly BarrierTuple[];
  movers?: readonly MoverTuple[];
}

/** Holes in row order; the targets light up in the order of the rows that have one. */
export function panelFromRows(
  holeRadius: number,
  rows: readonly PanelRow[],
  obstacles: PanelObstacles = {},
): PanelSpec {
  const holes: HoleTuple[] = [];
  const targets: number[] = [];
  for (const row of rows) {
    for (const x of row.xs) {
      if (x === row.target) targets.push(holes.length);
      holes.push([x, row.y]);
    }
  }
  return { holeRadius, holes, targets, ...obstacles };
}
