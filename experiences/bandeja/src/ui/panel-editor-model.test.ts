import { describe, expect, it } from 'vitest';

import { PANEL_SPACE } from '../contracts.js';
import { PANEL_LIMITS, validatePanel } from '../rules/panel.js';
import { PANEL_PRESETS } from '../rules/panels/index.js';
import {
  boardToPanel,
  dragPiece,
  editorPanelOf,
  emptyPanel,
  hitTest,
  isFull,
  NEW_BARRIER_LENGTH,
  NEW_MOVER_TRAVEL,
  parsePanelValue,
  placePiece,
  removePiece,
  stretchPiece,
  toggleTarget,
  toPanelValue,
  withRadius,
  type EditorPanel,
  type EditorTool,
} from './panel-editor-model.js';
import { FRAME, SCENE_SIZE } from './scene.js';

const place = (panel: EditorPanel, tool: EditorTool, x: number, y: number) => {
  const placed = placePiece(panel, tool, { x, y });
  if (!placed) throw new Error(`nothing placed with ${tool}`);
  return placed.panel;
};

describe('panel editor model', () => {
  it('reads the field value, or starts an empty panel', () => {
    expect(parsePanelValue(undefined)).toEqual(emptyPanel());
    expect(parsePanelValue({ holes: 'nope' })).toEqual(emptyPanel());
    const value = { holeRadius: 30, holes: [[500, 600]], targets: [0], bombs: [[200, 800]] };
    expect(parsePanelValue(value)).toEqual({ ...emptyPanel(30), ...value });
    // A drawing with obstacles only, kept while the first target is still to be placed.
    const draft = { holeRadius: 30, holes: [], targets: [], barriers: [[400, 450, 640]] };
    expect(parsePanelValue(draft)).toEqual({ ...emptyPanel(30), ...draft });
    expect(toPanelValue(parsePanelValue(draft))).toEqual(draft);
  });

  it('gives the field nothing for an empty panel, and leaves empty obstacle lists out', () => {
    expect(toPanelValue(emptyPanel())).toBeNull();
    const panel = place(emptyPanel(30), 'target', 500, 600);
    expect(toPanelValue(panel)).toEqual({ holeRadius: 30, holes: [[500, 600]], targets: [0] });
  });

  it('places targets in the order they light up, and traps that are not targets', () => {
    let panel = place(emptyPanel(30), 'target', 500, 800);
    panel = place(panel, 'trap', 200, 500);
    panel = place(panel, 'target', 800, 400);
    expect(panel.holes).toEqual([
      [500, 800],
      [200, 500],
      [800, 400],
    ]);
    expect(panel.targets).toEqual([0, 2]);
  });

  it('snaps to the grid and keeps pieces where they may be', () => {
    const panel = place(emptyPanel(30), 'target', 503, 1198);
    // Inside the panel, and no higher than the bar reaches.
    expect(panel.holes).toEqual([[500, 1140]]);
    const low = place(emptyPanel(30), 'bomb', 4, 100);
    // Inside the sides, and above the bottom band.
    expect(low.bombs).toEqual([[30, PANEL_LIMITS.bottomBand + 30]]);
  });

  it('places a barrier and a moving hole of the default size around the click', () => {
    let panel = place(emptyPanel(30), 'barrier', 400, 700);
    panel = place(panel, 'mover', 500, 1000);
    expect(panel.barriers).toEqual([
      [400, 700 - NEW_BARRIER_LENGTH / 2, 700 + NEW_BARRIER_LENGTH / 2],
    ]);
    expect(panel.movers).toEqual([[1000, 500 - NEW_MOVER_TRAVEL / 2, 500 + NEW_MOVER_TRAVEL / 2]]);
  });

  it('places nothing once a list is full, or with Erase', () => {
    let panel = emptyPanel(30);
    for (let i = 0; i < PANEL_LIMITS.maxMovers; i += 1)
      panel = place(panel, 'mover', 500, 300 + i * 100);
    expect(isFull(panel, 'mover')).toBe(true);
    expect(placePiece(panel, 'mover', { x: 500, y: 900 })).toBeNull();
    expect(placePiece(panel, 'erase', { x: 500, y: 900 })).toBeNull();
  });

  it('finds the piece under the pointer, and which end of a barrier or track', () => {
    let panel = place(emptyPanel(30), 'target', 500, 600);
    panel = place(panel, 'bomb', 200, 600);
    panel = place(panel, 'barrier', 800, 700);
    panel = place(panel, 'mover', 500, 1000);
    expect(hitTest(panel, { x: 510, y: 610 })).toEqual({ kind: 'hole', index: 0, grip: 'body' });
    expect(hitTest(panel, { x: 200, y: 620 })).toEqual({ kind: 'bomb', index: 0, grip: 'body' });
    expect(hitTest(panel, { x: 805, y: 780 })).toEqual({ kind: 'barrier', index: 0, grip: 'end' });
    expect(hitTest(panel, { x: 805, y: 620 })).toEqual({
      kind: 'barrier',
      index: 0,
      grip: 'start',
    });
    expect(hitTest(panel, { x: 800, y: 700 })).toEqual({ kind: 'barrier', index: 0, grip: 'body' });
    expect(hitTest(panel, { x: 350, y: 1000 })).toEqual({ kind: 'mover', index: 0, grip: 'start' });
    expect(hitTest(panel, { x: 500, y: 1000 })).toEqual({ kind: 'mover', index: 0, grip: 'body' });
    expect(hitTest(panel, { x: 500, y: 400 })).toBeNull();
  });

  it('drags a piece from where the drag started, and stretches an end', () => {
    let panel = place(emptyPanel(30), 'target', 500, 600);
    panel = place(panel, 'barrier', 800, 700);
    panel = place(panel, 'mover', 500, 1000);
    expect(
      dragPiece(panel, { kind: 'hole', index: 0, grip: 'body' }, { x: 33, y: -48 }).holes,
    ).toEqual([[530, 550]]);
    const barrier = { kind: 'barrier', index: 0 } as const;
    expect(dragPiece(panel, { ...barrier, grip: 'end' }, { x: 0, y: 100 }).barriers).toEqual([
      [800, 620, 880],
    ]);
    expect(dragPiece(panel, { ...barrier, grip: 'body' }, { x: -100, y: 40 }).barriers).toEqual([
      [700, 660, 820],
    ]);
    // An end dragged past the other swaps them, keeping the shortest length.
    expect(dragPiece(panel, { ...barrier, grip: 'end' }, { x: 0, y: -400 }).barriers).toEqual([
      [800, 380, 620],
    ]);
    const mover = { kind: 'mover', index: 0 } as const;
    expect(dragPiece(panel, { ...mover, grip: 'start' }, { x: -200, y: 0 }).movers).toEqual([
      [1000, 150, 650],
    ]);
    expect(dragPiece(panel, { ...mover, grip: 'body' }, { x: 900, y: 0 }).movers).toEqual([
      [1000, 670, 970],
    ]);
  });

  it('draws a new barrier or track from where it was pressed to where the pointer is', () => {
    let panel = place(emptyPanel(30), 'barrier', 400, 500);
    panel = place(panel, 'mover', 500, 1000);
    const barrier = { kind: 'barrier', index: 0 } as const;
    expect(stretchPiece(panel, barrier, { x: 400, y: 500 }, { x: 430, y: 720 }).barriers).toEqual([
      [400, 500, 720],
    ]);
    // Downwards works too; too short keeps the shortest length.
    expect(stretchPiece(panel, barrier, { x: 400, y: 500 }, { x: 400, y: 300 }).barriers).toEqual([
      [400, 300, 500],
    ]);
    expect(stretchPiece(panel, barrier, { x: 400, y: 500 }, { x: 400, y: 510 }).barriers).toEqual([
      [400, 500, 560],
    ]);
    const mover = { kind: 'mover', index: 0 } as const;
    expect(stretchPiece(panel, mover, { x: 500, y: 1000 }, { x: 200, y: 990 }).movers).toEqual([
      [1000, 200, 500],
    ]);
  });

  it('removes a hole and renumbers the targets after it', () => {
    let panel = place(emptyPanel(30), 'target', 500, 400);
    panel = place(panel, 'trap', 200, 600);
    panel = place(panel, 'target', 800, 800);
    const without = removePiece(panel, { kind: 'hole', index: 0 });
    expect(without.holes).toEqual([
      [200, 600],
      [800, 800],
    ]);
    expect(without.targets).toEqual([1]);
  });

  it('turns a trap into the next target and a target back into a trap', () => {
    let panel = place(emptyPanel(30), 'target', 500, 400);
    panel = place(panel, 'trap', 200, 600);
    panel = toggleTarget(panel, 1);
    expect(panel.targets).toEqual([0, 1]);
    expect(toggleTarget(panel, 0).targets).toEqual([1]);
  });

  it('keeps the hole size within its range', () => {
    expect(withRadius(emptyPanel(), 99).holeRadius).toBe(PANEL_LIMITS.maxHoleRadius);
    expect(withRadius(emptyPanel(), 3).holeRadius).toBe(PANEL_LIMITS.minHoleRadius);
  });

  it('starts from a preset as a valid copy', () => {
    const copy = editorPanelOf(PANEL_PRESETS.maze);
    const value = toPanelValue(copy);
    expect(value && validatePanel(value)).toEqual([]);
    copy.holes.push([0, 0]);
    expect(PANEL_PRESETS.maze.holes).not.toContain(copy.holes.at(-1));
  });

  it('maps a pixel of the letterboxed board to the panel', () => {
    // A board twice as tall as the scene's shape: the scene is centred vertically.
    const width = SCENE_SIZE.width;
    const height = SCENE_SIZE.height * 2;
    const top = (height - SCENE_SIZE.height) / 2;
    expect(boardToPanel(FRAME, top + FRAME, width, height)).toEqual({
      x: 0,
      y: PANEL_SPACE.height,
    });
    expect(boardToPanel(FRAME + 500, top + FRAME + 1200, width, height)).toEqual({ x: 500, y: 0 });
    // Half the size: every pixel is two units.
    const half = boardToPanel(
      FRAME / 2 + 250,
      FRAME / 2 + 300,
      SCENE_SIZE.width / 2,
      SCENE_SIZE.height / 2,
    );
    expect(half).toEqual({ x: 500, y: 600 });
  });
});
