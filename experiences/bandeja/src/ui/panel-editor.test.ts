// @vitest-environment happy-dom
import type { ConfigEditorContext, ConfigEditorValues } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { afterEach, describe, expect, it } from 'vitest';

import { catalogs } from '../catalogs.js';
import { PANEL_SPACE } from '../contracts.js';
import { PANEL_PRESETS } from '../rules/panels/index.js';
import { editors } from './editors.js';
import { mountPanelEditor } from './panel-editor.js';
import type { Renderer } from './renderer.js';
import { COLORS, FRAME, SCENE_SIZE, WELLS, type Scene, type Shape } from './scene.js';

function harness(options: { value?: unknown; values?: ConfigEditorValues; locale?: Locale } = {}) {
  const locale = options.locale ?? 'en-GB';
  let values: ConfigEditorValues = options.values ?? { panelPreset: 'custom', obstacles: true };
  const listeners = new Set<() => void>();
  const changes: unknown[] = [];
  const context: ConfigEditorContext = {
    locale,
    t: createTestTranslator(locale, catalogs),
    field: 'panel',
    value: options.value,
    onChange: (value) => changes.push(value),
    getValues: () => values,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  return {
    context,
    changes,
    listeners,
    setValues(next: ConfigEditorValues) {
      values = next;
      listeners.forEach((listener) => {
        listener();
      });
    },
  };
}

function fakeRenderer() {
  const scenes: Scene[] = [];
  const calls: string[] = [];
  const renderer: Renderer = {
    mount: () => calls.push('mount'),
    draw: (scene) => scenes.push(scene),
    resize: () => calls.push('resize'),
    destroy: () => calls.push('destroy'),
  };
  return { renderer, scenes, calls };
}

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const visible = (node: HTMLElement | null) => node !== null && !node.hidden;

function mount(game: ReturnType<typeof harness>) {
  const view = fakeRenderer();
  const unmount = mountPanelEditor(document.body, game.context, () => view.renderer);
  const board = q('bandeja-editor-board');
  if (!board) throw new Error('no board');
  // The board is drawn at the scene's own size, so a board pixel is a scene pixel.
  board.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: SCENE_SIZE.width, height: SCENE_SIZE.height }) as DOMRect;
  return { view, unmount, board };
}

/** The board pixel of a panel point. */
const pixel = (x: number, y: number) => ({
  clientX: x + FRAME,
  clientY: PANEL_SPACE.height - y + FRAME,
});

function pointer(board: HTMLElement, type: string, x: number, y: number, button = 0) {
  board.dispatchEvent(
    new PointerEvent(type, { ...pixel(x, y), button, pointerId: 1, bubbles: true }),
  );
}

function click(board: HTMLElement, x: number, y: number, button = 0) {
  pointer(board, 'pointerdown', x, y, button);
  pointer(board, 'pointerup', x, y, button);
}

const all = (shapes: readonly Shape[]): Shape[] =>
  shapes.flatMap((shape) => (shape.kind === 'group' ? all(shape.children) : [shape]));
const fills = (scene: Scene | undefined, color: string) =>
  all(scene?.shapes ?? []).filter(
    (shape) =>
      shape.kind === 'circle' &&
      typeof shape.fill === 'object' &&
      shape.fill.stops.some(([, stop]) => stop === color),
  ).length;

afterEach(() => {
  document.body.replaceChildren();
});

describe('bandeja panel editor', () => {
  it('is the editor the configuration schema names', () => {
    expect(Object.keys(editors)).toEqual(['panel']);
  });

  it('previews a ready-made panel read-only, with its obstacles only when they are on', () => {
    const game = harness({ values: { panelPreset: 'climb', obstacles: false } });
    const { view } = mount(game);
    // Only the board: no tools, settings, help, counts or issues.
    const shown = [...(q('bandeja-panel-editor')?.children ?? [])].filter(
      (child) => child instanceof HTMLElement && visible(child),
    );
    expect(shown).toEqual([q('bandeja-editor-board')]);
    expect(q('bandeja-editor-board')?.dataset.editable).toBe('false');
    expect(fills(view.scenes.at(-1), WELLS.bomb.deep)).toBe(0);
    game.setValues({ panelPreset: 'climb', obstacles: true });
    expect(fills(view.scenes.at(-1), WELLS.bomb.deep)).toBe(PANEL_PRESETS.climb.bombs?.length);
  });

  it('marks the open edges when Open sides is on', () => {
    const openEdges = (scene: Scene | undefined) =>
      all(scene?.shapes ?? []).filter(
        (shape) => shape.kind === 'polyline' && shape.stroke?.color === COLORS.openEdge,
      ).length;
    const game = harness({ values: { panelPreset: 'warmup', obstacles: false } });
    const { view } = mount(game);
    expect(openEdges(view.scenes.at(-1))).toBe(0);
    game.setValues({ panelPreset: 'warmup', obstacles: false, openSides: true });
    expect(openEdges(view.scenes.at(-1))).toBe(2);
    game.setValues({ panelPreset: 'custom', obstacles: false, openSides: true });
    expect(openEdges(view.scenes.at(-1))).toBe(2);
  });

  it('starts empty for Custom, and the mouse places targets in order', () => {
    const game = harness();
    const { board } = mount(game);
    expect(q('bandeja-editor-issues')?.textContent).toBe(
      'The panel is empty: place at least one target.',
    );
    click(board, 500, 400);
    click(board, 300, 700);
    expect(game.changes.at(-1)).toEqual({
      holeRadius: 32,
      holes: [
        [500, 400],
        [300, 700],
      ],
      targets: [0, 1],
    });
    expect(visible(q('bandeja-editor-valid'))).toBe(true);
    expect(q('bandeja-editor-counts')?.textContent).toBe(
      'Targets 2 · Holes 2 · Bombs 0 · Barriers 0 · Moving holes 0',
    );
  });

  it('places holes, bombs, barriers and moving holes with their tools', () => {
    const game = harness();
    const { board } = mount(game);
    click(board, 500, 400);
    q('bandeja-editor-tool-trap')?.click();
    click(board, 200, 400);
    q('bandeja-editor-tool-bomb')?.click();
    click(board, 800, 600);
    q('bandeja-editor-tool-barrier')?.click();
    click(board, 400, 700);
    q('bandeja-editor-tool-mover')?.click();
    click(board, 500, 1000);
    expect(q('bandeja-editor-tool-mover')?.getAttribute('aria-pressed')).toBe('true');
    expect(game.changes.at(-1)).toEqual({
      holeRadius: 32,
      holes: [
        [500, 400],
        [200, 400],
      ],
      targets: [0],
      bombs: [[800, 600]],
      barriers: [[400, 620, 780]],
      movers: [[1000, 350, 650]],
    });
  });

  it('draws a barrier by dragging from where it is pressed', () => {
    const game = harness();
    const { board } = mount(game);
    q('bandeja-editor-tool-barrier')?.click();
    pointer(board, 'pointerdown', 400, 450);
    pointer(board, 'pointermove', 400, 550);
    pointer(board, 'pointermove', 400, 640);
    pointer(board, 'pointerup', 400, 640);
    expect(game.changes.at(-1)).toMatchObject({ barriers: [[400, 450, 640]] });
  });

  it('drags a piece, toggles a target, and removes with a right-click or Erase', () => {
    const game = harness();
    const { board } = mount(game);
    click(board, 500, 400);
    q('bandeja-editor-tool-trap')?.click();
    click(board, 200, 600);
    // Drag hole 0 up by 100.
    pointer(board, 'pointerdown', 500, 400);
    pointer(board, 'pointermove', 500, 450);
    pointer(board, 'pointermove', 500, 500);
    pointer(board, 'pointerup', 500, 500);
    expect(game.changes.at(-1)).toMatchObject({
      holes: [
        [500, 500],
        [200, 600],
      ],
      targets: [0],
    });
    // With Target, a click on the hole makes it the next target.
    q('bandeja-editor-tool-target')?.click();
    click(board, 200, 600);
    expect(game.changes.at(-1)).toMatchObject({ targets: [0, 1] });
    // Right-click removes hole 0; the other target is renumbered.
    click(board, 500, 500, 2);
    expect(game.changes.at(-1)).toMatchObject({ holes: [[200, 600]], targets: [0] });
    q('bandeja-editor-tool-erase')?.click();
    click(board, 200, 600);
    expect(game.changes.at(-1)).toBeNull();
  });

  it('lists what is wrong and rings it on the board', () => {
    const game = harness();
    const { board, view } = mount(game);
    click(board, 500, 400);
    click(board, 560, 400);
    expect(q('bandeja-editor-issues')?.textContent).toBe(
      'Two pieces are too close: the ball needs room between them.',
    );
    expect(visible(q('bandeja-editor-valid'))).toBe(false);
    const marks = all(view.scenes.at(-1)?.shapes ?? []).filter(
      (shape) => shape.kind === 'circle' && shape.stroke?.color === 'rgb(255,212,0)',
    );
    expect(marks).toHaveLength(2);
  });

  it('starts from a ready-made panel, changes the hole size and clears', () => {
    const game = harness();
    mount(game);
    const start = q('bandeja-editor-start') as HTMLSelectElement;
    start.value = 'stroll';
    start.dispatchEvent(new Event('change'));
    expect(game.changes.at(-1)).toEqual(PANEL_PRESETS.stroll);
    const radius = q('bandeja-editor-radius') as HTMLInputElement;
    radius.value = '40';
    radius.dispatchEvent(new Event('input'));
    expect(game.changes.at(-1)).toMatchObject({ holeRadius: 40 });
    q('bandeja-editor-clear')?.click();
    expect(game.changes.at(-1)).toBeNull();
  });

  it('warns that drawn obstacles stay out while Obstacles is off', () => {
    const game = harness({
      values: { panelPreset: 'custom', obstacles: false },
      value: { holeRadius: 30, holes: [[500, 600]], targets: [0], bombs: [[200, 800]] },
    });
    mount(game);
    expect(visible(q('bandeja-editor-obstacles-off'))).toBe(true);
    game.setValues({ panelPreset: 'custom', obstacles: true });
    expect(visible(q('bandeja-editor-obstacles-off'))).toBe(false);
  });

  it('offers to discard a drawing while Panel is not Custom', () => {
    const value = { holeRadius: 30, holes: [[500, 600]], targets: [0] };
    const game = harness({ values: { panelPreset: 'zigzag' }, value });
    mount(game);
    expect(visible(q('bandeja-editor-notice'))).toBe(true);
    q('bandeja-editor-discard')?.click();
    expect(game.changes).toEqual([null]);
    expect(visible(q('bandeja-editor-notice'))).toBe(false);
  });

  it('does not edit a preview, and fills the empty field with null (no custom panel)', () => {
    const game = harness({ values: { panelPreset: 'warmup' } });
    const { board } = mount(game);
    expect(game.changes).toEqual([null]);
    click(board, 500, 400);
    expect(game.changes).toEqual([null]);
  });

  it('speaks pt-BR', () => {
    mount(harness({ locale: 'pt-BR' }));
    expect(q('bandeja-editor-tool-mover')?.textContent).toBe('Buraco móvel');
    expect(q('bandeja-editor-issues')?.textContent).toBe(
      'O painel está vazio: coloque pelo menos um alvo.',
    );
  });

  it('unmounts without leaving anything behind', () => {
    const game = harness();
    const { unmount, view } = mount(game);
    unmount();
    expect(document.body.children).toHaveLength(0);
    expect(view.calls).toContain('destroy');
    expect(game.listeners.size).toBe(0);
  });

  it('draws targets with a lit ring', () => {
    const game = harness();
    const { board, view } = mount(game);
    click(board, 500, 400);
    const rings = all(view.scenes.at(-1)?.shapes ?? []).filter(
      (shape) => shape.kind === 'circle' && shape.stroke?.color === COLORS.lit,
    );
    expect(rings).toHaveLength(1);
  });
});
