// The `panel` field editor of the room-creation form (GDD §6, "Panel editor"; SDK configuration field editors,
// ADR-0017). With Panel = Custom it shows the empty panel and the mouse draws on it: pick what to place, click to
// place it, drag to move it or to stretch a barrier or a track, right-click (or Erase) to remove it. With a
// ready-made panel it shows only a read-only preview of it, under the field's title. Every change is checked with `validatePanel` and the issues are
// listed in the form's language and ringed on the board. It only fills the field: it runs in the creator's browser,
// and the server validates the configuration again.
import type { ConfigEditorContext } from '@vuoo/experience-sdk/client';
import { formatNumber } from '@vuoo/i18n';

import { PANEL_PRESET_NAMES, PANEL_SPACE, type PanelPresetName } from '../contracts.js';
import {
  hasObstacles,
  PANEL_ISSUE_CODES,
  PANEL_LIMITS,
  playedPanel,
  validatePanel,
  type PanelIssue,
  type PanelIssueCode,
  type PanelSpec,
} from '../rules/panel.js';
import { PANEL_PRESETS } from '../rules/panels/index.js';
import type { Point } from '../rules/physics.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { el, type Translate } from './dom.js';
import {
  boardToPanel,
  dragPiece,
  EDITOR_TOOLS,
  editorPanelOf,
  emptyPanel,
  hitTest,
  isEmpty,
  isFull,
  parsePanelValue,
  placePiece,
  removePiece,
  stretchPiece,
  toggleTarget,
  toPanelValue,
  withRadius,
  type EditorPanel,
  type EditorTool,
  type Hit,
} from './panel-editor-model.js';
import type { Renderer } from './renderer.js';
import { buildScene, COLORS, FRAME, SCENE_SIZE, type Scene, type Shape } from './scene.js';

export const EDITOR_CSS = `
.bdj-editor { display: flex; flex-direction: column; gap: 10px; font: inherit; color: inherit; }
.bdj-editor [hidden] { display: none !important; }
.bdj-ed-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.bdj-editor button, .bdj-editor select { font: inherit; color: inherit; background: transparent;
  border: 1px solid rgba(127,127,127,0.6); border-radius: 8px; padding: 6px 10px; min-height: 36px; cursor: pointer; }
.bdj-editor option { color: #1d2024; background: #ffffff; }
.bdj-editor button:disabled { opacity: 0.45; cursor: default; }
.bdj-ed-tool[aria-pressed='true'] { background: #2f6fde; border-color: #2f6fde; color: #ffffff; }
.bdj-ed-row label { display: inline-flex; align-items: center; gap: 6px; }
.bdj-ed-row input[type='range'] { width: 9em; }
.bdj-ed-value { min-width: 2.5em; font-variant-numeric: tabular-nums; }
.bdj-ed-notice { margin: 0; padding: 8px 12px; border-radius: 8px; background: #fff4ce; color: #3d3000;
  border-left: 4px solid #e0a800; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.bdj-ed-notice span { flex: 1 1 18em; }
.bdj-ed-notice button { color: #3d3000; border-color: rgba(61,48,0,0.5); }
.bdj-ed-help { margin: 0; opacity: 0.85; }
.bdj-ed-help { font-size: 0.92em; }
.bdj-ed-stage { position: relative; width: min(100%, 520px); aspect-ratio: ${String(SCENE_SIZE.width)} / ${String(SCENE_SIZE.height)};
  overflow: hidden; border-radius: 10px; background: ${COLORS.background}; user-select: none; touch-action: none; }
.bdj-ed-stage[data-editable='true'] { cursor: crosshair; }
.bdj-ed-stage canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.bdj-ed-counts { margin: 0; opacity: 0.8; font-variant-numeric: tabular-nums; }
.bdj-ed-valid { margin: 0; padding: 6px 10px; border-left: 4px solid #2e9d4f; }
.bdj-ed-issues { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.bdj-ed-issues li { padding: 6px 10px; border-left: 4px solid #d93025; }
`;

/** A drag shorter than this (board pixels) is a click. */
const CLICK_SLOP = 4;
/** The issue marks on the board. */
const MARK = { issue: 'rgb(255,212,0)', edge: 'rgba(217,48,37,0.95)' } as const;

type Choice = PanelPresetName | 'custom' | 'none';

function choiceOf(values: Readonly<Record<string, unknown>>): Choice {
  const preset = values.panelPreset;
  if (preset === 'custom') return 'custom';
  if (typeof preset === 'string' && (PANEL_PRESET_NAMES as readonly string[]).includes(preset)) {
    return preset as PanelPresetName;
  }
  return 'none';
}

const ISSUE_KEYS = Object.fromEntries(
  PANEL_ISSUE_CODES.map((code) => [code, `bandeja.editor.issue.${code}`]),
) as Record<PanelIssueCode, `bandeja.editor.issue.${PanelIssueCode}`>;

/** The board's marks over the scene: a ring and the order on each target, a ring on each issue. */
function overlay(panel: PanelSpec, issues: readonly PanelIssue[]): Shape[] {
  const flip = (y: number) => PANEL_SPACE.height - y;
  const shapes: Shape[] = [];
  const r = panel.holeRadius;
  panel.targets.forEach((hole) => {
    const [x, y] = panel.holes[hole] ?? [];
    if (x === undefined || y === undefined) return;
    shapes.push({
      kind: 'circle',
      x,
      y: flip(y),
      r: r + 12,
      stroke: { color: COLORS.lit, width: 5 },
    });
  });
  for (const found of issues) {
    for (const place of found.places) {
      shapes.push(
        {
          kind: 'circle',
          x: place.x,
          y: flip(place.y),
          r: r + 18,
          stroke: { color: MARK.edge, width: 10 },
        },
        {
          kind: 'circle',
          x: place.x,
          y: flip(place.y),
          r: r + 18,
          stroke: { color: MARK.issue, width: 4 },
        },
      );
    }
  }
  return shapes;
}

/**
 * The panel as the board shows it: the lobby look, each target numbered in the order it lights up, and the dashed
 * open edges when the room has open sides.
 */
export function editorScene(
  panel: PanelSpec,
  issues: readonly PanelIssue[],
  number: (value: number) => string,
  openSides = false,
): Scene {
  const order = panel.holes.map((_, hole) => {
    const position = panel.targets.indexOf(hole);
    return position < 0 ? '' : number(position + 1);
  });
  const scene = buildScene({
    panel,
    openSides,
    speed: 1,
    phase: 'lobby',
    bar: { left: 60, right: 60 },
    atLimit: false,
    ball: null,
    tick: 0,
    elapsedTicks: 0,
    target: 0,
    lowerBar: false,
    lostCause: null,
    lostHole: null,
    effects: [],
    timeMs: 0,
    targetLabel: '',
    holeNumbers: order,
  });
  return {
    ...scene,
    shapes: [
      ...scene.shapes,
      { kind: 'group', alpha: 1, dx: FRAME, dy: FRAME, children: overlay(panel, issues) },
    ],
  };
}

/** Mounts the editor in `element`; returns the unmount function that removes everything it created. */
export function mountPanelEditor(
  element: HTMLElement,
  context: ConfigEditorContext,
  createRenderer: (doc: Document) => Renderer = createCanvas2dRenderer,
): () => void {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  const t: Translate = (key, params) => context.t(key, params);
  const number = (value: number) => formatNumber(context.locale, value);
  const listening = new AbortController();
  const { signal } = listening;

  let panel: EditorPanel = parsePanelValue(context.value);
  let tool: EditorTool = 'target';

  const style = el(doc, 'style');
  style.textContent = EDITOR_CSS;
  const root = el(doc, 'div', 'bdj-editor');
  root.dataset.testid = 'bandeja-panel-editor';

  // A drawing in the field while Panel is not Custom: the room would be refused with it.
  const notice = el(doc, 'p', 'bdj-ed-notice');
  notice.dataset.testid = 'bandeja-editor-notice';
  const discardButton = el(doc, 'button', '', t('bandeja.editor.discard'));
  discardButton.type = 'button';
  discardButton.dataset.testid = 'bandeja-editor-discard';
  notice.append(el(doc, 'span', '', t('bandeja.editor.notCustom')), discardButton);

  const obstaclesOff = el(doc, 'p', 'bdj-ed-notice');
  obstaclesOff.dataset.testid = 'bandeja-editor-obstacles-off';
  obstaclesOff.append(el(doc, 'span', '', t('bandeja.editor.obstaclesOff')));

  // The tools: what a click places.
  const tools = el(doc, 'div', 'bdj-ed-row');
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', t('bandeja.editor.tools'));
  const toolButtons = new Map<EditorTool, HTMLButtonElement>();
  for (const name of EDITOR_TOOLS) {
    const button = el(doc, 'button', 'bdj-ed-tool', t(`bandeja.editor.tool.${name}`));
    button.type = 'button';
    button.dataset.testid = `bandeja-editor-tool-${name}`;
    button.addEventListener(
      'click',
      () => {
        tool = name;
        sync();
      },
      { signal },
    );
    toolButtons.set(name, button);
    tools.append(button);
  }

  // The hole size, a ready-made panel to start from, and Clear.
  const settings = el(doc, 'div', 'bdj-ed-row');
  const radiusLabel = el(doc, 'label', '', t('bandeja.editor.radius'));
  const radius = el(doc, 'input');
  radius.type = 'range';
  radius.min = String(PANEL_LIMITS.minHoleRadius);
  radius.max = String(PANEL_LIMITS.maxHoleRadius);
  radius.step = '1';
  radius.dataset.testid = 'bandeja-editor-radius';
  const radiusValue = el(doc, 'span', 'bdj-ed-value');
  radiusLabel.append(radius, radiusValue);
  const startFrom = el(doc, 'select');
  startFrom.dataset.testid = 'bandeja-editor-start';
  startFrom.setAttribute('aria-label', t('bandeja.editor.startFrom'));
  const placeholder = el(doc, 'option', '', t('bandeja.editor.startFrom'));
  placeholder.value = '';
  startFrom.append(placeholder);
  for (const name of PANEL_PRESET_NAMES) {
    const option = el(doc, 'option', '', t(`bandeja.config.panelPreset.option.${name}`));
    option.value = name;
    startFrom.append(option);
  }
  const clearButton = el(doc, 'button', '', t('bandeja.editor.clear'));
  clearButton.type = 'button';
  clearButton.dataset.testid = 'bandeja-editor-clear';
  settings.append(radiusLabel, startFrom, clearButton);

  const help = el(doc, 'p', 'bdj-ed-help', t('bandeja.editor.help'));

  const stage = el(doc, 'div', 'bdj-ed-stage');
  stage.dataset.testid = 'bandeja-editor-board';
  stage.setAttribute('role', 'img');
  stage.setAttribute('aria-label', t('bandeja.editor.board'));
  const renderer = createRenderer(doc);
  renderer.mount(stage);

  const counts = el(doc, 'p', 'bdj-ed-counts');
  counts.dataset.testid = 'bandeja-editor-counts';
  const valid = el(doc, 'p', 'bdj-ed-valid', t('bandeja.editor.valid'));
  valid.dataset.testid = 'bandeja-editor-valid';
  const issuesList = el(doc, 'ul', 'bdj-ed-issues');
  issuesList.dataset.testid = 'bandeja-editor-issues';

  root.append(notice, tools, settings, help, stage, obstaclesOff, counts, valid, issuesList);
  element.append(style, root);

  /** Keeps the drawing and tells the form. */
  function commit(next: EditorPanel): void {
    panel = next;
    context.onChange(toPanelValue(panel));
    sync();
  }

  /** Shows what Panel selects now: a preset read-only, or the drawing for Custom. */
  function sync(): void {
    const values = context.getValues();
    const choice = choiceOf(values);
    const custom = choice === 'custom';
    const obstacles = values.obstacles === true;
    const openSides = values.openSides === true;
    notice.hidden = custom || isEmpty(panel);
    for (const control of [tools, settings, help, counts, valid, issuesList])
      control.hidden = !custom;
    stage.dataset.editable = String(custom);

    let shown: PanelSpec;
    let issues: PanelIssue[] = [];
    if (custom) {
      shown = toPanelValue(panel) ?? emptyPanel(panel.holeRadius);
      issues = panel.holes.length === 0 ? [] : validatePanel(shown);
      obstaclesOff.hidden = obstacles || !hasObstacles(shown);
      renderStatus(issues);
    } else if (choice === 'none') {
      stage.hidden = true;
      obstaclesOff.hidden = true;
      return;
    } else {
      shown = playedPanel(PANEL_PRESETS[choice], obstacles);
      obstaclesOff.hidden = true;
    }
    stage.hidden = false;
    for (const [name, button] of toolButtons) {
      button.setAttribute('aria-pressed', String(name === tool));
      button.disabled = isFull(panel, name);
    }
    radius.value = String(panel.holeRadius);
    radiusValue.textContent = number(panel.holeRadius);
    renderer.draw(editorScene(shown, issues, number, openSides));
  }

  function renderStatus(issues: readonly PanelIssue[]): void {
    counts.textContent = t('bandeja.editor.counts', {
      targets: number(panel.targets.length),
      holes: number(panel.holes.length),
      bombs: number(panel.bombs.length),
      barriers: number(panel.barriers.length),
      movers: number(panel.movers.length),
    });
    const empty = panel.holes.length === 0;
    valid.hidden = empty || issues.length > 0;
    const codes = empty ? ['EMPTY' as const] : [...new Set(issues.map((found) => found.code))];
    issuesList.replaceChildren(
      ...codes.map((code) =>
        el(doc, 'li', '', code === 'EMPTY' ? t('bandeja.editor.empty') : t(ISSUE_KEYS[code])),
      ),
    );
  }

  // Pointer: place, drag, stretch, erase. A drag keeps the panel it started from, so it never accumulates errors.
  let drag: {
    pointerId: number;
    start: { x: number; y: number };
    /** Where it was pressed, in panel space. */
    origin: Point;
    from: EditorPanel;
    hit: Hit;
    moved: boolean;
    placed: boolean;
  } | null = null;

  const pixelOf = (event: PointerEvent) => {
    const rect = stage.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top, rect };
  };
  const panelPoint = (event: PointerEvent): Point => {
    const { x, y, rect } = pixelOf(event);
    return boardToPanel(x, y, rect.width, rect.height);
  };

  stage.addEventListener(
    'pointerdown',
    (event) => {
      if (stage.dataset.editable !== 'true') return;
      event.preventDefault();
      const point = panelPoint(event);
      const hit = hitTest(panel, point);
      if (event.button === 2 || tool === 'erase') {
        if (hit) commit(removePiece(panel, hit));
        return;
      }
      if (event.button !== 0) return;
      const start = pixelOf(event);
      if (hit) {
        drag = {
          pointerId: event.pointerId,
          start,
          origin: point,
          from: panel,
          hit,
          moved: false,
          placed: false,
        };
      } else {
        const placed = placePiece(panel, tool, point);
        if (!placed) return;
        commit(placed.panel);
        // A new barrier or track is drawn from where it was pressed to where the button is let go.
        drag = {
          pointerId: event.pointerId,
          start,
          origin: point,
          from: panel,
          hit: { ...placed.piece, grip: 'body' },
          moved: false,
          placed: true,
        };
      }
      try {
        stage.setPointerCapture(event.pointerId);
      } catch {
        // Test DOMs may not support capture; the drag still works while the pointer is over the board.
      }
    },
    { signal },
  );

  stage.addEventListener(
    'pointermove',
    (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const { x, y, rect } = pixelOf(event);
      if (!drag.moved && Math.hypot(x - drag.start.x, y - drag.start.y) < CLICK_SLOP) return;
      drag.moved = true;
      const scale = Math.min(rect.width / SCENE_SIZE.width, rect.height / SCENE_SIZE.height) || 1;
      const delta = { x: (x - drag.start.x) / scale, y: -(y - drag.start.y) / scale };
      const { origin, from, hit, placed } = drag;
      const stretched = placed && (hit.kind === 'barrier' || hit.kind === 'mover');
      const end = { x: origin.x + delta.x, y: origin.y + delta.y };
      commit(stretched ? stretchPiece(from, hit, origin, end) : dragPiece(from, hit, delta));
    },
    { signal },
  );

  const endDrag = (event: PointerEvent) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { hit, moved, placed } = drag;
    drag = null;
    // A click on a hole with Target or Trap turns it into a target, or back into a trap.
    if (!moved && !placed && hit.kind === 'hole' && (tool === 'target' || tool === 'trap')) {
      const isTarget = panel.targets.includes(hit.index);
      if ((tool === 'target') !== isTarget) commit(toggleTarget(panel, hit.index));
    }
  };
  stage.addEventListener('pointerup', endDrag, { signal });
  stage.addEventListener('pointercancel', endDrag, { signal });
  stage.addEventListener(
    'contextmenu',
    (event) => {
      if (stage.dataset.editable === 'true') event.preventDefault();
    },
    { signal },
  );

  radius.addEventListener(
    'input',
    () => {
      commit(withRadius(panel, Number(radius.value)));
    },
    { signal },
  );
  startFrom.addEventListener(
    'change',
    () => {
      const name = startFrom.value as PanelPresetName | '';
      startFrom.value = '';
      if (name === '') return;
      commit(editorPanelOf(PANEL_PRESETS[name]));
    },
    { signal },
  );
  clearButton.addEventListener(
    'click',
    () => {
      commit(emptyPanel(panel.holeRadius));
    },
    { signal },
  );
  discardButton.addEventListener(
    'click',
    () => {
      panel = emptyPanel(panel.holeRadius);
      context.onChange(null);
      sync();
    },
    { signal },
  );
  win?.addEventListener(
    'resize',
    () => {
      renderer.resize();
      sync();
    },
    { signal },
  );

  // The field is required on the form (so it is not marked optional): with nothing drawn it holds `null`.
  if (context.value === undefined) context.onChange(null);
  // Panel picks what is shown; Obstacles whether a preset's obstacles are; Open sides whether the edges are open.
  const unsubscribe = context.subscribe(sync);
  sync();
  // The board has its size once the form lays it out.
  const frame = win?.requestAnimationFrame(() => {
    renderer.resize();
    sync();
  });

  return () => {
    unsubscribe();
    listening.abort();
    if (frame !== undefined) win?.cancelAnimationFrame(frame);
    renderer.destroy();
    style.remove();
    root.remove();
  };
}
