// The board of the level editor (GDD §7, "Level editor"): one level drawn with the big screen's own art, the tools
// that paint its tiles and place its pieces, the panel of the selected lever, button, platform or gate, and the
// level's checks with `validateLevel`, said in the creator's language and marked on the board. It edits only the
// level it shows; the editor that owns it keeps the list of levels and the field.
import type { Locale } from '@vuoo/i18n';

import type { FirewaterKey } from '../catalogs.js';
import { GRID_H, GRID_W, LEVEL_NAME_LENGTH, type Cell, type CustomLevel } from '../contracts.js';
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
  endPlacement,
  isTileTool,
  issueBoxes,
  issueText,
  moverBox,
  moverLabel,
  placement,
  setLink,
  setMoverEnd,
  TILE_TOOLS,
  updateMover,
  type Selection,
  type Tool,
  type Translate,
} from './level-editor-model.js';
import { fitSpace, type Renderer } from './renderer.js';
import { buildScene, staticLayers, type Layer, type Scene, type StaticLayers } from './scene.js';
import {
  deviceIconScene,
  expandIconScene,
  levelActionIconScene,
  moverIconScene,
  toolIconScene,
  type LevelAction,
} from './tool-icons.js';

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
.fw-ed-board > *, .fw-ed-view > *, .fw-ed-stage { flex: none; }
.fw-ed-view, .fw-ed-stage-box { display: contents; }
.fw-ed-board[data-expanded='true'] { position: fixed; inset: 0; z-index: 1000; overflow: auto; padding: 16px 24px;
  background: var(--color-card, Canvas); color: var(--color-card-foreground, CanvasText); }
.fw-ed-board[data-expanded='true'] .fw-ed-view { display: flex; flex-direction: column; gap: 10px; height: 100%;
  min-height: min-content; }
.fw-ed-board[data-expanded='true'] .fw-ed-stage-box { display: flex; justify-content: center; align-items: flex-start;
  flex: 1 1 0; min-height: 240px; container-type: size; }
.fw-ed-board[data-expanded='true'] .fw-ed-stage { width: min(100cqw, 100cqh * 16 / 9); }
.fw-ed-board[data-expanded='true'] .fw-ed-group[data-group='edit'] { flex-basis: auto; }
.fw-ed-board[data-expanded='true'] .fw-ed-tools { gap: 8px 10px; }
.fw-ed-board[data-expanded='true'] .fw-ed-tools .fw-ed-tool { width: 64px; padding: 4px 2px; gap: 3px;
  font-size: 0.75em; }
.fw-ed-board[data-expanded='true'] .fw-ed-tools .fw-ed-icon { width: 44px; height: 44px; }
.fw-ed-props { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: end; }
.fw-ed-props label { display: flex; flex-direction: column; gap: 4px; }
.fw-ed-props input[type='text'] { min-width: 16em; }
.fw-ed-props input[type='number'] { width: 9em; }
.fw-ed-tools { display: flex; flex-wrap: wrap; gap: 10px 14px; }
.fw-ed-group { display: flex; flex-direction: column; gap: 4px; }
.fw-ed-group[data-group='edit'] { flex-basis: 100%; }
.fw-ed-group-name { font-size: 0.85em; opacity: 0.75; }
.fw-ed-group-tools { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 6px; }
.fw-editor .fw-ed-tool { display: inline-flex; flex-direction: column; align-items: center; justify-content: flex-start;
  gap: 4px; width: 74px; padding: 6px 3px; font-size: 0.8em; line-height: 1.15; text-align: center; }
.fw-ed-tool[aria-pressed='true'] { border-color: #2f6fde; box-shadow: inset 0 0 0 2px #2f6fde;
  background: rgba(47,111,222,0.12); }
.fw-ed-icon { position: relative; display: block; width: 56px; height: 56px; flex: none; overflow: hidden;
  border-radius: 6px; background: #141a37; }
.fw-ed-icon .fw-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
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
.fw-ed-row input[aria-invalid='true'] { border-color: #d93025; outline: 2px solid #d93025; outline-offset: 0; }
.fw-ed-note { margin: 0; opacity: 0.8; }
.fw-ed-status p { margin: 0; }
.fw-ed-issues { margin: 4px 0 0; padding-left: 1.3em; }
.fw-ed-valid { color: #1e8e3e; }
`;

const TOOL_GROUPS: readonly {
  readonly id: string;
  readonly name: FirewaterKey;
  readonly tools: readonly Tool[];
}[] = [
  { id: 'tiles', name: 'firewater.editor.group.tiles', tools: TILE_TOOLS },
  {
    id: 'players',
    name: 'firewater.editor.group.players',
    tools: ['fireSpawn', 'waterSpawn', 'fireDoor', 'waterDoor', 'fireGem', 'waterGem'],
  },
  {
    id: 'pieces',
    name: 'firewater.editor.group.pieces',
    tools: ['lever', 'button', 'platform', 'gate'],
  },
  { id: 'edit', name: 'firewater.editor.group.edit', tools: ['select', 'remove'] },
];

const TOOL_KEYS = (tool: Tool) => `firewater.editor.tool.${tool}` as FirewaterKey;
const HELP_KEYS = (tool: Tool) => `firewater.editor.help.${tool}` as FirewaterKey;

/** Marks on top of the level: drawn by the editor only, never in a room. */
const MARK = {
  grid: 'rgba(255,255,255,0.07)',
  path: 'rgba(255,255,255,0.75)',
  hover: 'rgba(255,255,255,0.85)',
  /** A piece under the pointer that a click puts there, and one that cannot go there. */
  free: '#34c759',
  freeFill: 'rgba(52,199,89,0.18)',
  blocked: '#ff3b30',
  blockedFill: 'rgba(255,59,48,0.22)',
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
  /**
   * Adds a button with its icon to the Edit group, after Enlarge, for an action on the levels (export, save, delete);
   * the caller wires it. `setLabel` changes its visible text.
   */
  addLevelAction(
    action: LevelAction,
    testId: string,
    text: string,
  ): { readonly button: HTMLButtonElement; setLabel(text: string): void };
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

/** A piece drawn in the game's art on a button: a tool, or a piece a lever, button, platform or gate is linked to. */
interface Icon {
  readonly host: HTMLElement;
  readonly renderer: Renderer;
  scene: Scene;
  /** Drawn once its box has a size (`drawIcons`). */
  drawn: boolean;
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
  /** The size field of the panel refused last (it would break a level rule): red until the next edit. */
  let refused: 'width' | 'height' | null = null;

  const root = el(doc, 'div', 'fw-ed-board');
  root.dataset.testid = 'firewater-editor-board';

  // Name.
  const props = el(doc, 'div', 'fw-ed-props');
  const nameInput = el(doc, 'input');
  nameInput.type = 'text';
  nameInput.maxLength = LEVEL_NAME_LENGTH.max;
  nameInput.dataset.testid = 'firewater-editor-name';
  props.append(labelled(doc, t('firewater.editor.name'), nameInput));

  // Tools.
  const tools = el(doc, 'div', 'fw-ed-tools');
  tools.setAttribute('role', 'toolbar');
  tools.setAttribute('aria-label', t('firewater.editor.tools'));
  const toolButtons = new Map<Tool, HTMLButtonElement>();
  const toolIcons: Icon[] = [];
  /** The icons of the panel's links: made again with the panel. */
  let panelIcons: Icon[] = [];

  function iconOf(scene: Scene, name: string): Icon {
    const host = el(doc, 'span', 'fw-ed-icon');
    host.setAttribute('aria-hidden', 'true');
    host.dataset.icon = name;
    const iconRenderer = options.createRenderer(doc);
    iconRenderer.mount(host);
    return { host, renderer: iconRenderer, scene, drawn: false };
  }

  // The form is narrow: beside Select and Remove, a button gives the board the whole window while the creator paints.
  // It is not a tool: the tool in use stays.
  const expand = button(doc, '', 'firewater-editor-expand');
  expand.className = 'fw-ed-tool';
  expand.setAttribute('aria-pressed', 'false');
  const expandIcon = iconOf(expandIconScene(false), 'expand');
  const expandLabel = el(doc, 'span', '', t('firewater.editor.enlarge'));
  expand.append(expandIcon.host, expandLabel);
  toolIcons.push(expandIcon);

  /** The Edit group's row: Select, Remove, Enlarge, then the level actions (`addLevelAction`). */
  let editRow: HTMLElement | null = null;
  for (const group of TOOL_GROUPS) {
    const box = el(doc, 'div', 'fw-ed-group');
    box.dataset.group = group.id;
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', t(group.name));
    const row = el(doc, 'div', 'fw-ed-group-tools');
    box.append(el(doc, 'span', 'fw-ed-group-name', t(group.name)), row);
    for (const name of group.tools) {
      const node = button(doc, '', `firewater-editor-tool-${name}`);
      node.className = 'fw-ed-tool';
      node.dataset.tool = name;
      const icon = iconOf(toolIconScene(name), name);
      toolIcons.push(icon);
      node.append(icon.host, el(doc, 'span', '', t(TOOL_KEYS(name))));
      toolButtons.set(name, node);
      row.append(node);
    }
    if (group.id === 'edit') {
      row.append(expand);
      editRow = row;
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
  // Enlarged, the name, the tools, the board and the help fill the window: the board takes the height the tools leave,
  // however many rows they wrap into, and the panel and the checks follow below.
  const view = el(doc, 'div', 'fw-ed-view');
  const stageBox = el(doc, 'div', 'fw-ed-stage-box');
  stageBox.append(stage);
  view.append(props, tools, stageBox, help);
  root.append(view, panel, status);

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
    if (hover) shapes.push(hoverMark(current, hover));
    return shapes;
  }

  /**
   * What a click under the pointer would take (the piece placed, moved or removed, the tile painted or cleared, the
   * end of a platform's or gate's way): green where the click does it, red where it would break a level rule or pass
   * a limit, so a click there does nothing. With Select, or nothing to remove, the cell alone.
   */
  function hoverMark(current: CustomLevel, cell: Cell): Shape {
    const place =
      pickEnd === null ? placement(current, tool, cell) : endPlacement(current, pickEnd, cell);
    if (!place) return outline({ x: cell[0], y: cell[1], w: 1, h: 1 }, MARK.hover, 0.08);
    const { box, free } = place;
    return rect(box.x, box.y, box.w, box.h, {
      r: 0.08,
      fill: free ? MARK.freeFill : MARK.blockedFill,
      stroke: { color: free ? MARK.free : MARK.blocked, width: 0.14 },
      tag: free ? 'placement:free' : 'placement:blocked',
    });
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

  /** Draws the icons not drawn yet, once the board is laid out (hidden, they have no size). */
  function drawIcons(): void {
    for (const icon of [...toolIcons, ...panelIcons]) {
      if (icon.drawn || icon.host.clientWidth === 0) continue;
      icon.renderer.resize();
      icon.renderer.draw(icon.scene);
      icon.drawn = true;
    }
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
  }

  /**
   * The pieces linked to the selected one, as buttons like the tools': each shows its piece in its colours (a lever or
   * button in its own, a platform or gate striped in those of what moves it) and stays pressed while linked.
   */
  function linkButtons(
    name: string,
    entries: readonly { id: string; label: string; scene: Scene; linked: boolean }[],
  ): HTMLElement {
    const box = el(doc, 'div', 'fw-ed-group');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', name);
    const row = el(doc, 'div', 'fw-ed-group-tools');
    box.append(el(doc, 'span', 'fw-ed-group-name', name), row);
    for (const entry of entries) {
      const node = button(doc, '', `firewater-editor-link-${entry.id}`);
      node.className = 'fw-ed-tool';
      node.dataset.link = entry.id;
      node.setAttribute('aria-pressed', String(entry.linked));
      const icon = iconOf(entry.scene, entry.id);
      panelIcons.push(icon);
      node.append(icon.host, el(doc, 'span', '', entry.label));
      row.append(node);
    }
    return box;
  }

  function renderPanel(): void {
    for (const icon of panelIcons) icon.renderer.destroy();
    panelIcons = [];
    fillPanel();
    drawIcons();
  }

  function fillPanel(): void {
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
      const size = { min: MOVER_SIZE_MIN, max: MOVER_SIZE_MAX, step: 1 };
      const width = numberInput(doc, mover.size[0], size);
      width.dataset.control = 'width';
      const height = numberInput(doc, mover.size[1], size);
      height.dataset.control = 'height';
      for (const input of [width, height]) {
        if (input.dataset.control === refused) input.setAttribute('aria-invalid', 'true');
      }
      const speed = numberInput(doc, mover.speed, {
        min: MOVER_SPEED_MIN,
        max: MOVER_SPEED_MAX,
        step: 0.5,
      });
      speed.dataset.control = 'speed';
      const pick = button(doc, t('firewater.editor.pickEnd'), 'firewater-editor-pick-end');
      pick.dataset.control = 'pick';
      const [fx, fy] = mover.from;
      const [tx, ty] = mover.to;
      const distance = Math.abs(tx - fx) + Math.abs(ty - fy);
      const row = el(doc, 'div', 'fw-ed-row');
      row.append(
        labelled(doc, t('firewater.editor.width'), width),
        labelled(doc, t('firewater.editor.height'), height),
        labelled(
          doc,
          t('firewater.editor.speed', { min: MOVER_SPEED_MIN, max: MOVER_SPEED_MAX }),
          speed,
        ),
      );
      const actions = el(doc, 'div', 'fw-ed-row');
      actions.append(pick);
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
          : linkButtons(
              t('firewater.editor.movedBy'),
              current.devices.map((device, deviceIndex) => ({
                id: device.id,
                label: deviceLabel(t, current, deviceIndex),
                scene: deviceIconScene(current, deviceIndex),
                linked: mover.triggeredBy.includes(device.id),
              })),
            ),
        actions,
      );
      return;
    }
    const index = selection.index;
    const device = current.devices[index];
    if (!device) return;
    const heading = el(doc, 'h4');
    const swatch = el(doc, 'span', 'fw-ed-swatch');
    swatch.style.background = linkColor(index);
    heading.append(swatch, ` ${deviceLabel(t, current, index)}`);
    panel.replaceChildren(
      heading,
      current.movers.length === 0
        ? el(doc, 'p', 'fw-ed-note', t('firewater.editor.noMovers'))
        : linkButtons(
            t('firewater.editor.drives'),
            current.movers.map((mover, moverIndex) => ({
              id: String(moverIndex),
              label: moverLabel(t, current, moverIndex),
              scene: moverIconScene(current, moverIndex),
              linked: mover.triggeredBy.includes(device.id),
            })),
          ),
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
    // Shown only when there are problems: edits are checked as they are made, so a level without any needs no note.
    status.hidden = problems.length === 0;
    if (problems.length === 0) {
      status.replaceChildren();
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
    refused = null;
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
    // A click that would break a level rule is red under the pointer already: it does nothing.
    if (!edit || edit.blocked) return;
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
        // An end whose way breaks a rule is red under the pointer: the click does nothing, and the choice goes on.
        const next = setMoverEnd(level, pickEnd, cell);
        if (next === level) return;
        pickEnd = null;
        commit(next);
        return;
      }
      use(cell);
      // The tiles paint, and Remove removes, along a drag.
      if (isTileTool(tool) || tool === 'remove') {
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
    expandLabel.textContent = t(expanded ? 'firewater.editor.shrink' : 'firewater.editor.enlarge');
    expandIcon.scene = expandIconScene(expanded);
    expandIcon.host.dataset.icon = expanded ? 'shrink' : 'expand';
    // Enlarged, the tools are smaller, so the board gets more of the window: their icons are drawn at the new size.
    for (const icon of toolIcons) icon.drawn = false;
    renderer.resize();
    draw();
    drawIcons();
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

  panel.addEventListener(
    'change',
    (event) => {
      const current = level;
      const target = event.target;
      if (!current || !selection || !(target instanceof HTMLElement)) return;
      if (selection.kind !== 'mover') return;
      const control = target.dataset.control;
      const value = (target as HTMLInputElement | HTMLSelectElement).value;
      if (control === 'width' || control === 'height' || control === 'speed') {
        const next = updateMover(current, selection.index, { [control]: Number(value) });
        if (next !== current) {
          commit(next);
        } else {
          // Refused (it would break a level rule, such as covering another piece): the field keeps its size, in red.
          refused = control === 'speed' ? null : control;
          renderPanel();
        }
        // The panel was made again: the focus stays on the same field.
        panel.querySelector<HTMLElement>(`[data-control="${control}"]`)?.focus();
      }
    },
    { signal },
  );

  panel.addEventListener(
    'click',
    (event) => {
      const current = level;
      const target =
        event.target instanceof Element
          ? event.target.closest('[data-control], [data-link]')
          : null;
      if (!current || !selection || !(target instanceof HTMLButtonElement)) return;
      const link = target.dataset.link;
      if (link !== undefined) {
        // A link button toggles the link between the selected piece and its own.
        const linked = target.getAttribute('aria-pressed') !== 'true';
        if (selection.kind === 'mover') {
          commit(setLink(current, selection.index, link, linked));
        } else {
          const device = current.devices[selection.index];
          if (device) commit(setLink(current, Number(link), device.id, linked));
        }
        // The panel was made again: the focus stays on the same button.
        [...panel.querySelectorAll<HTMLElement>('[data-link]')]
          .find((node) => node.dataset.link === link)
          ?.focus();
        return;
      }
      if (target.dataset.control === 'pick' && selection.kind === 'mover') {
        pickEnd = selection.index;
        renderTools();
        draw();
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
          drawIcons();
        })
      : null;
  observer?.observe(stage);
  observer?.observe(tools);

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
      drawIcons();
      render();
    },
    addLevelAction(action, testId, text) {
      const node = button(doc, '', testId);
      node.className = 'fw-ed-tool';
      node.dataset.action = action;
      const icon = iconOf(levelActionIconScene(action), action);
      toolIcons.push(icon);
      const label = el(doc, 'span', '', text);
      node.append(icon.host, label);
      editRow?.append(node);
      drawIcons();
      return {
        button: node,
        setLabel(next) {
          label.textContent = next;
        },
      };
    },
    destroy() {
      observer?.disconnect();
      listening.abort();
      renderer.destroy();
      for (const icon of [...toolIcons, ...panelIcons]) icon.renderer.destroy();
      root.remove();
    },
  };
}
