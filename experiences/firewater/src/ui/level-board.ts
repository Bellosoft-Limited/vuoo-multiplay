// The board of the level editor (GDD §7, "Level editor"): one level drawn with the big screen's own art, the tools
// that paint its tiles and place its pieces, the panel of the selected lever, button, platform or gate, and the
// level's checks with `validateLevel`, said in the creator's language and marked on the board. It edits only the
// level it shows; the editor that owns it keeps the list of levels and the field.
import type { Locale } from '@vuoo/i18n';

import type { FirewaterKey } from '../catalogs.js';
import {
  GRID_H,
  GRID_W,
  LEVEL_NAME_LENGTH,
  MAX_TIME_LIMIT_SECONDS,
  MIN_TIME_LIMIT_SECONDS,
  MOVER_KINDS,
  type Cell,
  type CustomLevel,
  type MoverKind,
} from '../contracts.js';
import { createGame, publicStateOf } from '../rules/game.js';
import {
  MOVER_SIZE_MAX,
  MOVER_SIZE_MIN,
  MOVER_SPEED_MAX,
  MOVER_SPEED_MIN,
  validateLevel,
  type Box,
  type LevelIssue,
} from '../rules/level.js';
import { line, rect, type Shape } from './art-shapes.js';
import { linkColor } from './art-world.js';
import { viewOf } from './interpolation.js';
import {
  applyTool,
  deviceLabel,
  isTileTool,
  issueBoxes,
  issueText,
  moverBox,
  moverLabel,
  removeDevice,
  removeMover,
  setLink,
  setMoverEnd,
  setTimeLimit,
  TILE_TOOLS,
  updateMover,
  type Selection,
  type Tool,
  type Translate,
} from './level-editor-model.js';
import { fitSpace, type Renderer } from './renderer.js';
import { buildScene, staticLayers, type Layer, type StaticLayers } from './scene.js';

export const BOARD_CSS = `
.fw-editor { display: flex; flex-direction: column; gap: 10px; font: inherit; color: inherit; }
.fw-editor [hidden] { display: none !important; }
.fw-editor select, .fw-editor button, .fw-editor input { font: inherit; color: inherit; background: transparent;
  border: 1px solid rgba(127,127,127,0.6); border-radius: 8px; padding: 6px 10px; min-height: 36px; }
.fw-editor button, .fw-editor select { cursor: pointer; }
.fw-editor option, .fw-editor optgroup { color: #1d2024; background: #ffffff; }
.fw-editor button:disabled { opacity: 0.45; cursor: default; }
.fw-editor input[type='checkbox'] { min-height: 0; width: 18px; height: 18px; padding: 0; }
.fw-ed-board { display: flex; flex-direction: column; gap: 10px; }
.fw-ed-board > * { flex: none; }
.fw-ed-board[data-expanded='true'] { position: fixed; inset: 0; z-index: 1000; overflow: auto; padding: 16px 24px;
  background: Canvas; color: CanvasText; }
.fw-ed-board[data-expanded='true'] .fw-ed-stage { width: min(100%, calc((100vh - 240px) * 16 / 9));
  align-self: center; }
.fw-ed-props { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: end; }
.fw-ed-expand { margin-left: auto; }
.fw-ed-props label { display: flex; flex-direction: column; gap: 4px; }
.fw-ed-props input[type='text'] { min-width: 16em; }
.fw-ed-props input[type='number'] { width: 9em; }
.fw-ed-tools { display: flex; flex-wrap: wrap; gap: 6px 14px; }
.fw-ed-group { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.fw-ed-group-name { font-size: 0.85em; opacity: 0.75; margin-right: 2px; }
.fw-ed-tool { display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px; min-height: 32px; }
.fw-ed-tool[aria-pressed='true'] { border-color: #2f6fde; box-shadow: inset 0 0 0 2px #2f6fde; }
.fw-ed-swatch { display: inline-block; width: 12px; height: 12px; border-radius: 3px;
  border: 1px solid rgba(127,127,127,0.7); flex: none; }
.fw-ed-help { margin: 0; opacity: 0.85; min-height: 2.8em; }
.fw-ed-help[data-picking='true'] { opacity: 1; font-weight: 600; color: #2f6fde; }
.fw-ed-stage { position: relative; width: 100%; aspect-ratio: 16 / 9; overflow: hidden; border-radius: 10px;
  background: #090c1d; cursor: crosshair; touch-action: none; user-select: none; }
.fw-ed-stage .fw-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.fw-ed-panel { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 10px;
  border: 1px solid rgba(127,127,127,0.35); }
.fw-ed-panel h4 { margin: 0; font-size: 1em; }
.fw-ed-row { display: flex; flex-wrap: wrap; align-items: end; gap: 8px 12px; }
.fw-ed-row label { display: flex; flex-direction: column; gap: 4px; }
.fw-ed-row input[type='number'] { width: 6.5em; }
.fw-ed-links { margin: 0; padding: 0; border: 0; display: flex; flex-wrap: wrap; gap: 6px 14px; }
.fw-ed-links legend { padding: 0; margin-bottom: 4px; font-size: 0.9em; opacity: 0.8; }
.fw-ed-links label { display: inline-flex; align-items: center; gap: 6px; }
.fw-ed-note { margin: 0; opacity: 0.8; }
.fw-ed-status p { margin: 0; }
.fw-ed-issues { margin: 4px 0 0; padding-left: 1.3em; }
.fw-ed-valid { color: #1e8e3e; }
`;

const TOOL_GROUPS: readonly { readonly name: FirewaterKey; readonly tools: readonly Tool[] }[] = [
  { name: 'firewater.editor.group.tiles', tools: TILE_TOOLS },
  {
    name: 'firewater.editor.group.players',
    tools: ['fireSpawn', 'waterSpawn', 'fireDoor', 'waterDoor', 'fireGem', 'waterGem'],
  },
  { name: 'firewater.editor.group.pieces', tools: ['lever', 'button', 'platform', 'gate'] },
  { name: 'firewater.editor.group.edit', tools: ['select', 'remove'] },
];

/** The colour beside each tool's name, close to how the board draws it. */
const SWATCH: Readonly<Record<Tool, string>> = {
  empty: '#0f1430',
  wall: '#5b6384',
  oneWay: '#b7bfdc',
  lava: '#ff6b2c',
  water: '#2f8cff',
  acid: '#47d14f',
  fireSpawn: '#ff7a2f',
  waterSpawn: '#3aa0ff',
  fireDoor: '#c2410c',
  waterDoor: '#1d4ed8',
  fireGem: '#ff4d3a',
  waterGem: '#38bdf8',
  lever: '#e8b923',
  button: '#e0457b',
  platform: '#2a3150',
  gate: '#2a3150',
  select: 'transparent',
  remove: 'transparent',
};

const TOOL_KEYS = (tool: Tool) => `firewater.editor.tool.${tool}` as FirewaterKey;
const HELP_KEYS = (tool: Tool) => `firewater.editor.help.${tool}` as FirewaterKey;
const KIND_KEYS: Readonly<Record<MoverKind, FirewaterKey>> = {
  platform: 'firewater.editor.tool.platform',
  gate: 'firewater.editor.tool.gate',
};

/** Marks on top of the level: drawn by the editor only, never in a room. */
const MARK = {
  grid: 'rgba(255,255,255,0.07)',
  path: 'rgba(255,255,255,0.75)',
  hover: 'rgba(255,255,255,0.85)',
  selected: '#ffd400',
  issue: '#ff3b30',
} as const;

export interface LevelBoardOptions {
  readonly t: Translate;
  readonly locale: Locale;
  readonly createRenderer: (doc: Document) => Renderer;
  /** Every edit of the level shown, as it happens. */
  onChange(level: CustomLevel): void;
}

export interface LevelBoard {
  readonly root: HTMLElement;
  /** Shows a level to edit; another level than the one shown starts with nothing selected. */
  show(level: CustomLevel, index: number): void;
  destroy(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(doc: Document, text: string, testId: string): HTMLButtonElement {
  const node = el(doc, 'button', '', text);
  node.type = 'button';
  node.dataset.testid = testId;
  return node;
}

function numberInput(
  doc: Document,
  value: number | undefined,
  limits: { min: number; max: number; step: number },
): HTMLInputElement {
  const input = el(doc, 'input');
  input.type = 'number';
  input.min = String(limits.min);
  input.max = String(limits.max);
  input.step = String(limits.step);
  input.value = value === undefined ? '' : String(value);
  return input;
}

function labelled(doc: Document, text: string, control: HTMLElement): HTMLLabelElement {
  const label = el(doc, 'label');
  label.append(el(doc, 'span', '', text), control);
  return label;
}

export function createLevelBoard(doc: Document, options: LevelBoardOptions): LevelBoard {
  const { t, locale } = options;
  const listening = new AbortController();
  const { signal } = listening;

  let level: CustomLevel | null = null;
  let shownIndex = -1;
  let tool: Tool = 'wall';
  let selection: Selection = null;
  /** The platform or gate whose end the next click sets. */
  let pickEnd: number | null = null;
  let hover: Cell | null = null;
  let painting = false;
  let lastCell: Cell | null = null;
  let issues: LevelIssue[] = [];

  const root = el(doc, 'div', 'fw-ed-board');
  root.dataset.testid = 'firewater-editor-board';

  // Name and own time limit.
  const props = el(doc, 'div', 'fw-ed-props');
  const nameInput = el(doc, 'input');
  nameInput.type = 'text';
  nameInput.maxLength = LEVEL_NAME_LENGTH.max;
  nameInput.dataset.testid = 'firewater-editor-name';
  const limitInput = numberInput(doc, undefined, {
    min: MIN_TIME_LIMIT_SECONDS,
    max: MAX_TIME_LIMIT_SECONDS,
    step: 10,
  });
  limitInput.dataset.testid = 'firewater-editor-time-limit';
  limitInput.placeholder = t('firewater.editor.timeLimitPlaceholder');
  // The form is narrow: the board can take the whole window while the creator paints.
  const expand = button(doc, t('firewater.editor.enlarge'), 'firewater-editor-expand');
  expand.className = 'fw-ed-expand';
  expand.setAttribute('aria-pressed', 'false');
  props.append(
    labelled(doc, t('firewater.editor.name'), nameInput),
    labelled(
      doc,
      t('firewater.editor.timeLimit', { min: MIN_TIME_LIMIT_SECONDS, max: MAX_TIME_LIMIT_SECONDS }),
      limitInput,
    ),
    expand,
  );

  // Tools.
  const tools = el(doc, 'div', 'fw-ed-tools');
  tools.setAttribute('role', 'toolbar');
  tools.setAttribute('aria-label', t('firewater.editor.tools'));
  const toolButtons = new Map<Tool, HTMLButtonElement>();
  for (const group of TOOL_GROUPS) {
    const box = el(doc, 'div', 'fw-ed-group');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', t(group.name));
    box.append(el(doc, 'span', 'fw-ed-group-name', t(group.name)));
    for (const name of group.tools) {
      const node = button(doc, '', `firewater-editor-tool-${name}`);
      node.className = 'fw-ed-tool';
      node.dataset.tool = name;
      const swatch = el(doc, 'span', 'fw-ed-swatch');
      swatch.style.background = SWATCH[name];
      node.append(swatch, el(doc, 'span', '', t(TOOL_KEYS(name))));
      toolButtons.set(name, node);
      box.append(node);
    }
    tools.append(box);
  }

  const help = el(doc, 'p', 'fw-ed-help');
  help.setAttribute('aria-live', 'polite');
  help.dataset.testid = 'firewater-editor-help';

  const stage = el(doc, 'div', 'fw-ed-stage');
  stage.dataset.testid = 'firewater-editor-stage';
  stage.setAttribute('role', 'img');
  stage.setAttribute('aria-label', t('firewater.editor.board'));

  const panel = el(doc, 'div', 'fw-ed-panel');
  panel.dataset.testid = 'firewater-editor-panel';

  const status = el(doc, 'div', 'fw-ed-status');
  status.setAttribute('role', 'status');
  status.dataset.testid = 'firewater-editor-status';

  // What changes while the creator edits (the help, the panel, the checks) is below the board, so it never moves.
  root.append(props, tools, stage, help, panel, status);

  const renderer = options.createRenderer(doc);
  renderer.mount(stage);

  // -------------------------------------------------------------------------------------------------------------
  // Drawing.

  let statics: StaticLayers | null = null;
  function staticsOf(current: CustomLevel): StaticLayers {
    // The background and tiles are kept by identity while the tiles do not change, so the renderer keeps its bitmap.
    if (statics && statics.level.tiles === current.tiles && statics.level.id === current.id) {
      statics = { ...statics, level: current };
    } else {
      statics = staticLayers(current);
    }
    return statics;
  }

  function outline(box: Box, color: string, width: number, dash?: number[]): Shape {
    return rect(box.x, box.y, box.w, box.h, {
      r: 0.08,
      stroke: { color, width, ...(dash ? { dash } : {}) },
    });
  }

  function marks(current: CustomLevel): Shape[] {
    const shapes: Shape[] = [];
    for (let x = 1; x < GRID_W; x += 1)
      shapes.push(line([x, 0, x, GRID_H], { color: MARK.grid, width: 0.03 }));
    for (let y = 1; y < GRID_H; y += 1)
      shapes.push(line([0, y, GRID_W, y], { color: MARK.grid, width: 0.03 }));
    // Where each platform or gate moves to, and the way between.
    current.movers.forEach((mover) => {
      const [fx, fy] = mover.from;
      const [tx, ty] = mover.to;
      if (fx === tx && fy === ty) return;
      const [w, h] = mover.size;
      shapes.push(
        line([fx + w / 2, fy + h / 2, tx + w / 2, ty + h / 2], {
          color: MARK.path,
          width: 0.06,
          dash: [0.25, 0.18],
        }),
        outline(moverBox(mover, mover.to), MARK.path, 0.07, [0.25, 0.18]),
      );
    });
    for (const issue of issues) {
      for (const box of issueBoxes(current, issue)) shapes.push(outline(box, MARK.issue, 0.1));
    }
    const selected = selectedBox(current);
    if (selected) shapes.push(outline(selected, MARK.selected, 0.12));
    if (hover) {
      const picking = pickEnd === null ? undefined : current.movers[pickEnd];
      const box = picking
        ? moverBox(picking, endOf(current, pickEnd ?? 0, hover))
        : { x: hover[0], y: hover[1], w: 1, h: 1 };
      shapes.push(outline(box, MARK.hover, 0.08));
    }
    return shapes;
  }

  /** Where a platform or gate would move to if the board were clicked at `cell`. */
  function endOf(current: CustomLevel, index: number, cell: Cell): Cell {
    return setMoverEnd(current, index, cell).movers[index]?.to ?? cell;
  }

  function selectedBox(current: CustomLevel): Box | null {
    if (selection?.kind === 'device') {
      const device = current.devices[selection.index];
      return device ? { x: device.at[0], y: device.at[1], w: 1, h: 1 } : null;
    }
    if (selection?.kind === 'mover') {
      const mover = current.movers[selection.index];
      return mover ? moverBox(mover, mover.from) : null;
    }
    return null;
  }

  function draw(): void {
    if (!level) return;
    const current = level;
    const game = createGame({ levels: [current], startLevelIndex: 0, hearts: 3 });
    const scene = buildScene(staticsOf(current), {
      view: viewOf(publicStateOf(game)),
      timeMs: 0,
      effects: [],
      kit: { t, locale, levels: [current] },
      maxHearts: 3,
      join: null,
      miniQr: false,
    });
    // No HUD or lobby card: the level alone, with the editor's marks on top.
    const layers: Layer[] = scene.layers.filter(
      (layer) => layer.name !== 'hud' && layer.name !== 'overlays',
    );
    layers.push({ name: 'overlays', shapes: marks(current), static: false });
    renderer.draw({ ...scene, layers });
  }

  // -------------------------------------------------------------------------------------------------------------
  // The rest of the board.

  function renderTools(): void {
    for (const [name, node] of toolButtons)
      node.setAttribute('aria-pressed', String(name === tool));
    const mover = pickEnd === null || !level ? null : moverLabel(t, level, pickEnd);
    help.dataset.picking = String(mover !== null);
    help.textContent =
      mover === null ? t(HELP_KEYS(tool)) : t('firewater.editor.help.pickEnd', { piece: mover });
  }

  function renderProps(): void {
    if (!level) return;
    if (doc.activeElement !== nameInput) nameInput.value = level.name;
    if (doc.activeElement !== limitInput) {
      limitInput.value = level.timeLimitSeconds === undefined ? '' : String(level.timeLimitSeconds);
    }
  }

  function linkBox(
    legend: string,
    entries: { label: string; color?: string; checked: boolean; id: string }[],
  ) {
    const fieldset = el(doc, 'fieldset', 'fw-ed-links');
    fieldset.append(el(doc, 'legend', '', legend));
    for (const entry of entries) {
      const box = el(doc, 'input');
      box.type = 'checkbox';
      box.checked = entry.checked;
      box.dataset.link = entry.id;
      const label = el(doc, 'label');
      label.append(box);
      if (entry.color) {
        const swatch = el(doc, 'span', 'fw-ed-swatch');
        swatch.style.background = entry.color;
        label.append(swatch);
      }
      label.append(el(doc, 'span', '', entry.label));
      fieldset.append(label);
    }
    return fieldset;
  }

  function renderPanel(): void {
    const current = level;
    const exists =
      selection?.kind === 'mover'
        ? current?.movers[selection.index] !== undefined
        : selection?.kind === 'device' && current?.devices[selection.index] !== undefined;
    if (!current || selection === null || !exists) {
      panel.hidden = true;
      panel.replaceChildren();
      return;
    }
    panel.hidden = false;
    if (selection.kind === 'mover') {
      const index = selection.index;
      const mover = current.movers[index];
      if (!mover) return;
      const kind = el(doc, 'select');
      kind.dataset.control = 'kind';
      for (const option of MOVER_KINDS) {
        const node = el(doc, 'option', '', t(KIND_KEYS[option]));
        node.value = option;
        kind.append(node);
      }
      kind.value = mover.kind;
      const size = { min: MOVER_SIZE_MIN, max: MOVER_SIZE_MAX, step: 1 };
      const width = numberInput(doc, mover.size[0], size);
      width.dataset.control = 'width';
      const height = numberInput(doc, mover.size[1], size);
      height.dataset.control = 'height';
      const speed = numberInput(doc, mover.speed, {
        min: MOVER_SPEED_MIN,
        max: MOVER_SPEED_MAX,
        step: 0.5,
      });
      speed.dataset.control = 'speed';
      const pick = button(doc, t('firewater.editor.pickEnd'), 'firewater-editor-pick-end');
      pick.dataset.control = 'pick';
      const remove = button(
        doc,
        t('firewater.editor.removePiece'),
        'firewater-editor-remove-piece',
      );
      remove.dataset.control = 'remove';
      const [fx, fy] = mover.from;
      const [tx, ty] = mover.to;
      const distance = Math.abs(tx - fx) + Math.abs(ty - fy);
      const row = el(doc, 'div', 'fw-ed-row');
      row.append(
        labelled(doc, t('firewater.editor.kind'), kind),
        labelled(doc, t('firewater.editor.width'), width),
        labelled(doc, t('firewater.editor.height'), height),
        labelled(
          doc,
          t('firewater.editor.speed', { min: MOVER_SPEED_MIN, max: MOVER_SPEED_MAX }),
          speed,
        ),
      );
      const actions = el(doc, 'div', 'fw-ed-row');
      actions.append(pick, remove);
      panel.replaceChildren(
        el(doc, 'h4', '', moverLabel(t, current, index)),
        row,
        el(
          doc,
          'p',
          'fw-ed-note',
          distance === 0
            ? t('firewater.editor.still')
            : t('firewater.editor.moves', { count: distance }),
        ),
        current.devices.length === 0
          ? el(doc, 'p', 'fw-ed-note', t('firewater.editor.noDevices'))
          : linkBox(
              t('firewater.editor.movedBy'),
              current.devices.map((device, deviceIndex) => ({
                id: device.id,
                label: deviceLabel(t, current, deviceIndex),
                color: linkColor(deviceIndex),
                checked: mover.triggeredBy.includes(device.id),
              })),
            ),
        actions,
      );
      return;
    }
    const index = selection.index;
    const device = current.devices[index];
    if (!device) return;
    const remove = button(doc, t('firewater.editor.removePiece'), 'firewater-editor-remove-piece');
    remove.dataset.control = 'remove';
    const heading = el(doc, 'h4');
    const swatch = el(doc, 'span', 'fw-ed-swatch');
    swatch.style.background = linkColor(index);
    heading.append(swatch, ` ${deviceLabel(t, current, index)}`);
    panel.replaceChildren(
      heading,
      current.movers.length === 0
        ? el(doc, 'p', 'fw-ed-note', t('firewater.editor.noMovers'))
        : linkBox(
            t('firewater.editor.drives'),
            current.movers.map((mover, moverIndex) => ({
              id: String(moverIndex),
              label: moverLabel(t, current, moverIndex),
              checked: mover.triggeredBy.includes(device.id),
            })),
          ),
      remove,
    );
  }

  function renderStatus(): void {
    const current = level;
    if (!current) return;
    const problems = issues.map((issue) => {
      const item = el(doc, 'li', '', issueText(t, locale, current, issue));
      item.dataset.code = issue.code;
      return item;
    });
    if (current.name.trim().length === 0) {
      const item = el(doc, 'li', '', t('firewater.editor.issue.nameMissing'));
      item.dataset.code = 'NAME_MISSING';
      problems.unshift(item);
    }
    status.dataset.valid = String(problems.length === 0);
    if (problems.length === 0) {
      status.replaceChildren(el(doc, 'p', 'fw-ed-valid', t('firewater.editor.levelValid')));
      return;
    }
    const list = el(doc, 'ul', 'fw-ed-issues');
    list.append(...problems);
    status.replaceChildren(el(doc, 'p', '', t('firewater.editor.levelInvalid')), list);
  }

  function render(): void {
    renderTools();
    renderProps();
    renderPanel();
    renderStatus();
    draw();
  }

  /** An edit of the level: checks, panel and drawing follow, and the owner hears of it. */
  function commit(next: CustomLevel): void {
    level = next;
    issues = validateLevel(next);
    if (selection?.kind === 'mover' && !next.movers[selection.index]) selection = null;
    if (selection?.kind === 'device' && !next.devices[selection.index]) selection = null;
    if (pickEnd !== null && !next.movers[pickEnd]) pickEnd = null;
    options.onChange(next);
    render();
  }

  // -------------------------------------------------------------------------------------------------------------
  // Input.

  function cellOf(event: PointerEvent): Cell | null {
    const box = stage.getBoundingClientRect();
    const fit = fitSpace(box.width, box.height, GRID_W, GRID_H);
    if (fit.scale <= 0) return null;
    const x = Math.floor((event.clientX - box.left - fit.offsetX) / fit.scale);
    const y = Math.floor((event.clientY - box.top - fit.offsetY) / fit.scale);
    return x < 0 || y < 0 || x >= GRID_W || y >= GRID_H ? null : [x, y];
  }

  function use(cell: Cell): void {
    if (!level) return;
    const edit = applyTool(level, tool, cell);
    if (!edit) return;
    if (edit.selection !== undefined) selection = edit.selection;
    if (edit.pickEnd !== undefined) pickEnd = edit.pickEnd;
    if (edit.level === level) render();
    else commit(edit.level);
  }

  stage.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || !level) return;
      const cell = cellOf(event);
      if (!cell) return;
      event.preventDefault();
      if (pickEnd !== null) {
        const index = pickEnd;
        pickEnd = null;
        commit(setMoverEnd(level, index, cell));
        return;
      }
      use(cell);
      if (isTileTool(tool)) {
        painting = true;
        lastCell = cell;
        try {
          stage.setPointerCapture(event.pointerId);
        } catch {
          // A synthetic pointer cannot be captured; painting still follows the moves over the board.
        }
      }
    },
    { signal },
  );

  stage.addEventListener(
    'pointermove',
    (event) => {
      const cell = cellOf(event);
      const moved = cell?.[0] !== hover?.[0] || cell?.[1] !== hover?.[1];
      hover = cell;
      if (painting && cell && (cell[0] !== lastCell?.[0] || cell[1] !== lastCell[1])) {
        lastCell = cell;
        use(cell);
      } else if (moved) {
        draw();
      }
    },
    { signal },
  );

  const stopPainting = () => {
    painting = false;
    lastCell = null;
  };
  stage.addEventListener('pointerup', stopPainting, { signal });
  stage.addEventListener('pointercancel', stopPainting, { signal });
  stage.addEventListener(
    'pointerleave',
    () => {
      hover = null;
      if (!painting) draw();
    },
    { signal },
  );

  root.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape') return;
      if (pickEnd !== null) {
        pickEnd = null;
        render();
      } else if (root.dataset.expanded === 'true') {
        setExpanded(false);
      }
    },
    { signal },
  );

  tools.addEventListener(
    'click',
    (event) => {
      const target = event.target instanceof Element ? event.target.closest('[data-tool]') : null;
      const name =
        target instanceof HTMLElement ? (target.dataset.tool as Tool | undefined) : undefined;
      if (!name || !toolButtons.has(name)) return;
      tool = name;
      pickEnd = null;
      renderTools();
      draw();
    },
    { signal },
  );

  function setExpanded(expanded: boolean): void {
    root.dataset.expanded = String(expanded);
    expand.setAttribute('aria-pressed', String(expanded));
    expand.textContent = t(expanded ? 'firewater.editor.shrink' : 'firewater.editor.enlarge');
    renderer.resize();
    draw();
  }

  expand.addEventListener(
    'click',
    () => {
      setExpanded(root.dataset.expanded !== 'true');
    },
    { signal },
  );

  nameInput.addEventListener(
    'input',
    () => {
      if (level) commit({ ...level, name: nameInput.value.slice(0, LEVEL_NAME_LENGTH.max) });
    },
    { signal },
  );
  nameInput.addEventListener(
    'change',
    () => {
      if (level && level.name !== level.name.trim()) commit({ ...level, name: level.name.trim() });
    },
    { signal },
  );

  limitInput.addEventListener(
    'change',
    () => {
      if (!level) return;
      const raw = limitInput.value.trim();
      commit(setTimeLimit(level, raw === '' ? undefined : Number(raw)));
    },
    { signal },
  );

  panel.addEventListener(
    'change',
    (event) => {
      const current = level;
      const target = event.target;
      if (!current || !selection || !(target instanceof HTMLElement)) return;
      if (target instanceof HTMLInputElement && target.type === 'checkbox') {
        const link = target.dataset.link ?? '';
        if (selection.kind === 'mover') {
          commit(setLink(current, selection.index, link, target.checked));
        } else {
          const device = current.devices[selection.index];
          if (device) commit(setLink(current, Number(link), device.id, target.checked));
        }
        return;
      }
      if (selection.kind !== 'mover') return;
      const control = target.dataset.control;
      const value = (target as HTMLInputElement | HTMLSelectElement).value;
      if (control === 'kind' && (MOVER_KINDS as readonly string[]).includes(value)) {
        commit(updateMover(current, selection.index, { kind: value as MoverKind }));
      } else if (control === 'width' || control === 'height' || control === 'speed') {
        commit(updateMover(current, selection.index, { [control]: Number(value) }));
      }
    },
    { signal },
  );

  panel.addEventListener(
    'click',
    (event) => {
      const current = level;
      const target =
        event.target instanceof Element ? event.target.closest('[data-control]') : null;
      if (!current || !selection || !(target instanceof HTMLButtonElement)) return;
      if (target.dataset.control === 'pick' && selection.kind === 'mover') {
        pickEnd = selection.index;
        renderTools();
        draw();
      } else if (target.dataset.control === 'remove') {
        const removed =
          selection.kind === 'mover'
            ? removeMover(current, selection.index)
            : removeDevice(current, selection.index);
        selection = null;
        pickEnd = null;
        commit(removed);
      }
    },
    { signal },
  );

  const win = doc.defaultView;
  const observer =
    win && 'ResizeObserver' in win
      ? new win.ResizeObserver(() => {
          renderer.resize();
          draw();
        })
      : null;
  observer?.observe(stage);

  return {
    root,
    show(next, index) {
      // Another level (a row moved, one removed): nothing of the last one stays selected.
      if (index !== shownIndex || next.id !== level?.id) {
        selection = null;
        pickEnd = null;
        hover = null;
        shownIndex = index;
      }
      level = next;
      issues = validateLevel(next);
      render();
    },
    destroy() {
      observer?.disconnect();
      listening.abort();
      renderer.destroy();
      root.remove();
    },
  };
}
