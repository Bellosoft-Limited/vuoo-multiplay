// The drawing board of the room-creation form (GDD §6, "Track editor"), shared by the `track` and `cup` editors: a
// live preview of one track with the real look. A preset is shown read-only, with its direction; a drawn track gets
// the point handles, a button on each crossing that switches it between a bridge and a flat crossing, the toolbar
// (start from a preset or a saved track, clear, delete, reverse, undo and redo, also with Ctrl+Z and Ctrl+Y), the
// checks with `validateTrack` and their fix suggestions, and the bar that saves it by name in the browser. It only
// helps to fill a field: the editor that owns it decides what an edit changes, and the server validates the
// configuration.
import type { Locale } from '@vuoo/i18n';
import { formatNumber } from '@vuoo/i18n';

import {
  TRACK_NAME_LENGTH,
  TRACK_PRESET_NAMES,
  TRACK_SPACE,
  type TrackPresetName,
} from '../contracts.js';
import {
  sampleAt,
  traceTrack,
  TRACK_LIMITS,
  validateTrack,
  type TrackGeometry,
  type TrackIssue,
} from '../rules/track.js';
import { el, type Translate } from './dom.js';
import type { Renderer } from './renderer.js';
import { MAX_SAVED_TRACKS, type SavedTrackStore } from './saved-tracks.js';
import { buildStaticScene, COLORS, type Layer, type Shape, type StaticScene } from './scene.js';
import {
  addPoint,
  carryFlat,
  crossingMarkSpot,
  crossingSpots,
  deletePoint,
  issueMessage,
  movePoint,
  nudgePoint,
  presetFlat,
  presetPoints,
  previewGeometry,
  reverseDirection,
  screenToSpace,
  toggleFlat,
  type EditorPoint,
} from './track-editor-model.js';
import {
  applySuggestion,
  MAX_CHANGES,
  searchSuggestion,
  type TrackChange,
  type TrackSuggestion,
} from './track-editor-suggest.js';

export const BOARD_CSS = `
.sa-editor { display: flex; flex-direction: column; gap: 10px; font: inherit; color: inherit; }
.sa-ed-board:focus { outline: none; }
.sa-editor [hidden] { display: none !important; }
.sa-ed-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sa-ed-toolbar label { display: inline-flex; align-items: center; gap: 6px; }
.sa-editor select, .sa-editor button, .sa-editor input { font: inherit; color: inherit; background: transparent;
  border: 1px solid rgba(127,127,127,0.6); border-radius: 8px; padding: 6px 10px; min-height: 36px; }
.sa-editor button, .sa-editor select { cursor: pointer; }
.sa-editor option, .sa-editor optgroup { color: #1d2024; background: #ffffff; }
.sa-editor button:disabled { opacity: 0.45; cursor: default; }
.sa-ed-count { margin-left: auto; opacity: 0.8; font-variant-numeric: tabular-nums; }
.sa-ed-notice { margin: 0; padding: 8px 12px; border-radius: 8px; background: #fff4ce; color: #3d3000;
  border-left: 4px solid #e0a800; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sa-ed-notice span { flex: 1 1 18em; }
.sa-ed-notice button { color: #3d3000; border-color: rgba(61,48,0,0.5); }
.sa-ed-caption { margin: 0; opacity: 0.85; }
.sa-ed-stage { position: relative; width: 100%; aspect-ratio: 16 / 9; overflow: hidden; border-radius: 10px;
  background: ${COLORS.letterbox}; touch-action: manipulation; user-select: none; }
.sa-ed-stage[data-editable='true'] { cursor: crosshair; }
.sa-ed-stage .sa-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.sa-ed-handles { position: absolute; inset: 0; }
.sa-ed-handle { position: absolute; width: 26px; height: 26px; margin: -13px 0 0 -13px; padding: 0;
  border-radius: 50%; border: 2px solid #14161a; background: #ffffff; color: #14161a; cursor: grab;
  font: 700 11px/22px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; text-align: center;
  touch-action: none; box-shadow: 0 1px 3px rgba(0,0,0,0.45); min-height: 0; }
.sa-ed-handle[data-start='true'] { background: #14161a; color: #ffffff; border-color: #ffd400; }
.sa-ed-handle[data-selected='true'] { outline: 3px solid #2f6fde; outline-offset: 2px; z-index: 1; }
.sa-ed-handle:focus-visible { outline: 3px solid #2f6fde; outline-offset: 2px; }
.sa-ed-handle:active { cursor: grabbing; }
.sa-ed-crossing { position: absolute; transform: translate(-50%, -50%); min-height: 0 !important;
  padding: 3px 9px !important; border-radius: 999px !important; font-size: 12px; font-weight: 700;
  white-space: nowrap; color: #14161a !important; background: #ffffff !important;
  border: 2px solid #14161a !important; box-shadow: 0 1px 4px rgba(0,0,0,0.5); cursor: pointer; }
.sa-ed-crossing[aria-pressed='true'] { background: #fac814 !important; }
.sa-ed-crossing:focus-visible { outline: 3px solid #2f6fde; outline-offset: 2px; }
@media (pointer: coarse) {
  .sa-ed-handle { width: 34px; height: 34px; margin: -17px 0 0 -17px; line-height: 30px; font-size: 13px; }
}
.sa-ed-help { margin: 0; opacity: 0.8; font-size: 0.92em; }
.sa-ed-save { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sa-ed-save label { display: inline-flex; align-items: center; gap: 6px; flex: 1 1 16em; }
.sa-ed-save input { flex: 1 1 auto; min-width: 8em; }
.sa-ed-save-message { margin: 0; flex-basis: 100%; }
.sa-ed-save-message[data-kind='error'] { color: #d93025; }
.sa-ed-status p { margin: 0; }
.sa-ed-valid { padding: 6px 10px; border-left: 4px solid #2e9d4f; }
.sa-ed-issues { margin: 6px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
.sa-ed-issues li { padding: 6px 10px; border-left: 4px solid #d93025; }
.sa-ed-suggest { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; padding: 6px 10px;
  border-left: 4px solid #2e9d4f; }
.sa-ed-suggest p { flex: 1 1 18em; }
.sa-ed-suggest[data-state='searching'], .sa-ed-suggest[data-state='none'] {
  border-left-color: rgba(127,127,127,0.6); }
.sa-ed-suggest[data-state='searching'] p, .sa-ed-suggest[data-state='none'] p { opacity: 0.8; }
`;

/** Edits Undo can take back; the oldest is forgotten past this. */
const MAX_HISTORY = 100;
/** Arrow keys move a point by 1 virtual pixel, or by this much with Shift. */
const NUDGE_BIG = 10;
/** Distance along the track between two direction arrows. */
const ARROW_SPACING = 260;
/** Quiet time after the last edit before looking for a fix, so typing or clicking does not start a search each time. */
const SUGGEST_DELAY_MS = 250;
/** Time a search may take per slice, so the editor stays responsive while it runs. */
const SUGGEST_SLICE_MS = 8;

const MARK = {
  polygon: 'rgba(255,255,255,0.85)',
  arrow: 'rgba(255,212,0,0.95)',
  arrowEdge: 'rgba(20,22,26,0.85)',
  issue: 'rgb(255,212,0)',
  issueEdge: 'rgba(217,48,37,0.95)',
  suggest: 'rgb(46,204,113)',
  suggestEdge: 'rgba(20,22,26,0.85)',
} as const;

/** A chevron pointing along `angle` at (x, y): the race direction. */
function arrow(x: number, y: number, angle: number): Shape {
  return {
    kind: 'group',
    x,
    y,
    angle,
    children: [
      {
        kind: 'polyline',
        points: [-15, -17, 17, 0, -15, 17, -5, 0],
        closed: true,
        fill: MARK.arrow,
        stroke: { color: MARK.arrowEdge, width: 2 },
      },
    ],
  };
}

/** The board's marks over the preview: control polygon, race direction and the places of the issues. */
function overlayShapes(
  points: readonly EditorPoint[],
  track: TrackGeometry | null,
  issues: readonly TrackIssue[],
): Shape[] {
  const shapes: Shape[] = [];
  if (track) {
    const count = Math.max(3, Math.floor(track.length / ARROW_SPACING));
    for (let k = 0; k < count; k++) {
      const at = sampleAt(track, ((k + 0.5) * track.length) / count);
      shapes.push(arrow(at.x, at.y, at.heading));
    }
  } else if (points.length >= 2) {
    shapes.push({
      kind: 'polyline',
      points: points.flatMap(([x, y]) => [x, y]),
      closed: points.length >= 3,
      stroke: { color: MARK.polygon, width: 4, dash: [14, 10] },
    });
    const sides = points.length >= 3 ? points.length : 1;
    for (let i = 0; i < sides; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      if (!a || !b || (a[0] === b[0] && a[1] === b[1])) continue;
      shapes.push(
        arrow((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.atan2(b[1] - a[1], b[0] - a[0])),
      );
    }
  }
  for (const issue of issues) {
    for (const place of issue.places) {
      shapes.push(
        {
          kind: 'circle',
          x: place.x,
          y: place.y,
          r: 38,
          stroke: { color: MARK.issueEdge, width: 10 },
        },
        { kind: 'circle', x: place.x, y: place.y, r: 38, stroke: { color: MARK.issue, width: 4 } },
      );
    }
  }
  return shapes;
}

/** A green dashed line with a dark edge, as every suggested mark has. */
function suggestLine(coords: readonly number[], closed: boolean, width: number): Shape[] {
  return [
    {
      kind: 'polyline',
      points: coords,
      closed,
      stroke: { color: MARK.suggestEdge, width: width + 3 },
    },
    {
      kind: 'polyline',
      points: coords,
      closed,
      stroke: { color: MARK.suggest, width, dash: [12, 8] },
    },
  ];
}

/** A green ring where a suggested point goes. */
function suggestRing([x, y]: EditorPoint): Shape[] {
  return [
    { kind: 'circle', x, y, r: 20, stroke: { color: MARK.suggestEdge, width: 9 } },
    { kind: 'circle', x, y, r: 20, stroke: { color: MARK.suggest, width: 5 } },
    { kind: 'circle', x, y, r: 6, fill: MARK.suggest },
  ];
}

/** A green cross over a point the suggestion removes. */
function suggestCross([x, y]: EditorPoint): Shape[] {
  const arm = 18;
  return [-1, 1].flatMap((side) => {
    const line = [x - arm, y - arm * side, x + arm, y + arm * side];
    return [
      {
        kind: 'polyline',
        points: line,
        closed: false,
        stroke: { color: MARK.suggestEdge, width: 10 },
      },
      { kind: 'polyline', points: line, closed: false, stroke: { color: MARK.suggest, width: 5 } },
    ] satisfies Shape[];
  });
}

/**
 * The suggested changes over the preview: the centre line of the track they lead to, dashed in green, and a mark for
 * each change: a ring where a point goes, with a dashed line from where it was (or from its neighbours when it is
 * new), and a cross on a point to remove.
 */
function suggestionShapes(suggestion: TrackSuggestion, centreLine: readonly number[]): Shape[] {
  const { points } = suggestion;
  const shapes: Shape[] = centreLine.length > 0 ? suggestLine(centreLine, true, 3) : [];
  for (const change of suggestion.changes) {
    if (change.kind === 'remove') {
      shapes.push(...suggestCross(change.at));
      continue;
    }
    const target = change.kind === 'move' ? change.to : change.at;
    const from =
      change.kind === 'move'
        ? [change.from]
        : [
            points[(change.index - 1 + points.length) % points.length],
            points[(change.index + 1) % points.length],
          ];
    for (const point of from) {
      if (point) shapes.push(...suggestLine([point[0], point[1], target[0], target[1]], false, 4));
    }
  }
  for (const change of suggestion.changes) {
    if (change.kind !== 'remove')
      shapes.push(...suggestRing(change.kind === 'move' ? change.to : change.at));
  }
  return shapes;
}

const PLAIN_GRASS: Layer = {
  name: 'grass',
  shapes: [
    {
      kind: 'rect',
      x: 0,
      y: 0,
      w: TRACK_SPACE.width,
      h: TRACK_SPACE.height,
      fill: COLORS.grass,
    },
  ],
  static: true,
};

/** What the board shows: a preset (read-only) or a drawn track, with the name it is saved under. */
export type BoardTrack =
  | { readonly kind: 'preset'; readonly preset: TrackPresetName }
  | {
      readonly kind: 'drawn';
      readonly points: readonly EditorPoint[];
      /** Indexes of the crossings that are flat (GDD §6); every other crossing is a bridge. */
      readonly flat: readonly number[];
      readonly name: string;
    };

export interface TrackBoardOptions {
  readonly t: Translate;
  readonly locale: Locale;
  readonly saved: SavedTrackStore;
  readonly createRenderer: (doc: Document) => Renderer;
  /** The form's `lanes`, read on every check. */
  lanes(): number;
  /** The form's `difficulty`, read on every check: it decides which bends get marks. */
  difficulty(): number;
  /** A drawn track's points or flat crossings changed (a drag reports once, when it ends). */
  onTrack(points: EditorPoint[], flat: number[]): void;
  /** A drawn track's name changed: typed, or taken from a saved track picked in Start from. */
  onName(name: string): void;
}

export interface TrackBoard {
  readonly root: HTMLElement;
  /** Shows another track; the selection and any running suggestion search are dropped. */
  show(track: BoardTrack): void;
  /** Draws again (another field changed, such as `lanes`). */
  refresh(): void;
  destroy(): void;
}

/** The drawing as an edit left it, for Undo and Redo. */
interface HistoryStep {
  readonly points: EditorPoint[];
  readonly flat: number[];
  readonly selected: number | null;
}

const sameFlat = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((index, i) => b[i] === index);

const samePoints = (a: readonly EditorPoint[], b: readonly EditorPoint[]): boolean =>
  a.length === b.length &&
  a.every(([x, y], i) => {
    const other = b[i];
    return other !== undefined && other[0] === x && other[1] === y;
  });

const sameTrack = (a: BoardTrack | null, b: BoardTrack): boolean =>
  a !== null &&
  (a.kind === 'preset'
    ? b.kind === 'preset' && a.preset === b.preset
    : b.kind === 'drawn' && a.points === b.points);

/** Builds the board in `doc`; the caller places `root` and calls `destroy` to remove it and its listeners. */
export function createTrackBoard(doc: Document, options: TrackBoardOptions): TrackBoard {
  const { t, saved } = options;
  const win = doc.defaultView;
  const number = (value: number) => formatNumber(options.locale, value);
  const listening = new AbortController();
  const { signal } = listening;

  let shown: BoardTrack | null = null;
  let points: EditorPoint[] = [];
  let flat: number[] = [];
  let editable = false;
  let selected: number | null = null;
  let drag: { index: number; pointerId: number; moved: boolean; before: HistoryStep } | null = null;
  /** Edits of the drawn track shown, oldest first; cleared when another track is shown. */
  const undoStack: HistoryStep[] = [];
  const redoStack: HistoryStep[] = [];

  const root = el(doc, 'div', 'sa-editor sa-ed-board');
  // Focusable, so a click anywhere on the board (the stage included) lets Ctrl+Z and Ctrl+Y reach it.
  root.tabIndex = -1;

  // Toolbar.
  const toolbar = el(doc, 'div', 'sa-ed-toolbar');
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', t('superautorama.editor.toolbar'));
  const presetLabel = el(doc, 'label', '', t('superautorama.editor.startFrom'));
  const presetSelect = el(doc, 'select');
  presetSelect.dataset.testid = 'superautorama-editor-preset';
  presetLabel.append(presetSelect);
  const button = (key: Parameters<Translate>[0], testId: string) => {
    const node = el(doc, 'button', '', t(key));
    node.type = 'button';
    node.dataset.testid = testId;
    return node;
  };
  const clearButton = button('superautorama.editor.clear', 'superautorama-editor-clear');
  const deleteButton = button('superautorama.editor.deletePoint', 'superautorama-editor-delete');
  const reverseButton = button('superautorama.editor.reverse', 'superautorama-editor-reverse');
  const undoButton = button('superautorama.editor.undo', 'superautorama-editor-undo');
  undoButton.setAttribute('aria-keyshortcuts', 'Control+Z Meta+Z');
  const redoButton = button('superautorama.editor.redo', 'superautorama-editor-redo');
  redoButton.setAttribute('aria-keyshortcuts', 'Control+Y Control+Shift+Z Meta+Shift+Z');
  const count = el(doc, 'span', 'sa-ed-count');
  count.setAttribute('aria-live', 'polite');
  toolbar.append(
    presetLabel,
    undoButton,
    redoButton,
    clearButton,
    deleteButton,
    reverseButton,
    count,
  );

  // The preview: the real track drawn by the game's renderer, with the point handles on top.
  const stage = el(doc, 'div', 'sa-ed-stage');
  stage.dataset.testid = 'superautorama-editor-stage';
  stage.setAttribute('role', 'group');
  const renderer = options.createRenderer(doc);
  renderer.mount(stage);
  const handles = el(doc, 'div', 'sa-ed-handles');
  stage.append(handles);
  /** One button on each crossing of the drawn track, before the point handles so those stay on top. */
  const marks: HTMLButtonElement[] = [];

  const help = el(doc, 'p', 'sa-ed-help', t('superautorama.editor.help'));
  const crossingHelp = el(doc, 'p', 'sa-ed-help', t('superautorama.editor.crossingHelp'));
  crossingHelp.dataset.testid = 'superautorama-editor-crossing-help';
  const keyboardHelp = el(doc, 'p', 'sa-ed-help', t('superautorama.editor.keyboardHelp'));

  // Saving by name in the browser.
  const saveBar = el(doc, 'div', 'sa-ed-save');
  saveBar.dataset.testid = 'superautorama-editor-save';
  const nameLabel = el(doc, 'label', '', t('superautorama.editor.saveName'));
  const nameInput = el(doc, 'input');
  nameInput.type = 'text';
  nameInput.maxLength = TRACK_NAME_LENGTH.max;
  nameInput.autocomplete = 'off';
  nameInput.dataset.testid = 'superautorama-editor-name';
  nameLabel.append(nameInput);
  const saveButton = button('superautorama.editor.save', 'superautorama-editor-save-button');
  const replaceButton = button('superautorama.editor.replace', 'superautorama-editor-replace');
  const cancelButton = button('superautorama.editor.cancel', 'superautorama-editor-cancel');
  const removeSavedButton = button(
    'superautorama.editor.deleteSaved',
    'superautorama-editor-delete-saved',
  );
  const saveMessage = el(doc, 'p', 'sa-ed-save-message');
  saveMessage.setAttribute('role', 'status');
  saveMessage.dataset.testid = 'superautorama-editor-save-message';
  saveBar.append(
    nameLabel,
    saveButton,
    replaceButton,
    cancelButton,
    removeSavedButton,
    saveMessage,
  );

  const status = el(doc, 'div', 'sa-ed-status');
  status.dataset.testid = 'superautorama-editor-status';
  status.setAttribute('role', 'status');
  const verdict = el(doc, 'p');
  const issueList = el(doc, 'ul', 'sa-ed-issues');
  const suggestBox = el(doc, 'div', 'sa-ed-suggest');
  suggestBox.dataset.testid = 'superautorama-editor-suggestion';
  const suggestText = el(doc, 'p');
  const applyButton = el(doc, 'button', '', t('superautorama.editor.suggest.apply'));
  applyButton.type = 'button';
  applyButton.dataset.testid = 'superautorama-editor-apply';
  suggestBox.append(suggestText, applyButton);
  status.append(verdict, issueList);

  root.append(toolbar, stage, help, crossingHelp, keyboardHelp, saveBar, status);

  // ---------------------------------------------------------------------------------------------------------
  // Start from: the presets, then the saved tracks.

  const SAVED_PREFIX = 'saved:';
  function fillStartFrom(): void {
    const option = (value: string, text: string) => {
      const node = el(doc, 'option', '', text);
      node.value = value;
      return node;
    };
    const builtIn = el(doc, 'optgroup');
    builtIn.label = t('superautorama.editor.startFromBuiltIn');
    builtIn.append(
      ...TRACK_PRESET_NAMES.map((name) => option(name, t(`superautorama.track.${name}`))),
    );
    const savedTracks = saved.list();
    const savedGroup = el(doc, 'optgroup');
    savedGroup.label = t('superautorama.editor.startFromSaved');
    savedGroup.append(
      ...savedTracks.map((track) => option(`${SAVED_PREFIX}${track.name}`, track.name)),
    );
    presetSelect.replaceChildren(
      option('', t('superautorama.editor.startFromPlaceholder')),
      builtIn,
      ...(savedTracks.length > 0 ? [savedGroup] : []),
    );
  }

  // ---------------------------------------------------------------------------------------------------------
  // Rendering. The handles and the toolbar follow every change at once; validation and the preview, which cost
  // a few milliseconds, run once per animation frame.

  const buttons: HTMLButtonElement[] = [];

  function syncHandles(): void {
    const shownPoints = editable ? points : [];
    while (buttons.length < shownPoints.length) {
      const handle = el(doc, 'button', 'sa-ed-handle');
      handle.type = 'button';
      handle.dataset.index = String(buttons.length);
      buttons.push(handle);
      handles.append(handle);
    }
    while (buttons.length > shownPoints.length) buttons.pop()?.remove();
    shownPoints.forEach(([x, y], index) => {
      const handle = buttons[index];
      if (!handle) return;
      handle.style.left = `${String((x / TRACK_SPACE.width) * 100)}%`;
      handle.style.top = `${String((y / TRACK_SPACE.height) * 100)}%`;
      handle.textContent = number(index + 1);
      handle.dataset.start = String(index === 0);
      handle.dataset.selected = String(index === selected);
      handle.setAttribute(
        'aria-label',
        t(index === 0 ? 'superautorama.editor.pointStart' : 'superautorama.editor.point', {
          number: index + 1,
          x,
          y,
        }),
      );
    });
  }

  function syncControls(): void {
    for (const node of [toolbar, help, keyboardHelp, saveBar]) node.hidden = !editable;
    stage.dataset.editable = String(editable);
    stage.setAttribute(
      'aria-label',
      editable
        ? t('superautorama.editor.stage')
        : t('superautorama.editor.previewStage', {
            track: shown?.kind === 'preset' ? t(`superautorama.track.${shown.preset}`) : '',
          }),
    );
    const full = points.length >= TRACK_LIMITS.maxPoints;
    count.textContent = full
      ? t('superautorama.editor.full', { max: TRACK_LIMITS.maxPoints })
      : t('superautorama.editor.pointCount', { count: points.length });
    clearButton.disabled = points.length === 0;
    deleteButton.disabled = selected === null;
    reverseButton.disabled = points.length < 3;
    undoButton.disabled = undoStack.length === 0;
    redoButton.disabled = redoStack.length === 0;
    syncSaveBar();
  }

  /**
   * Validation and static layers of the last points, flat crossings, lanes and difficulty drawn: a resize or another
   * field reuses them.
   */
  let checked: { key: string; issues: TrackIssue[]; scene: StaticScene | null } | null = null;

  function check(): { key: string; issues: TrackIssue[]; scene: StaticScene | null } {
    const lanes = options.lanes();
    const difficulty = options.difficulty();
    const key = JSON.stringify([points, flat, lanes, difficulty]);
    if (checked?.key === key) return checked;
    const issues = validateTrack({ points, flat }, lanes);
    const track = previewGeometry(points, flat, lanes, issues);
    let scene: StaticScene | null;
    try {
      scene = track ? buildStaticScene(track, difficulty) : null;
    } catch {
      scene = null;
    }
    checked = { key, issues, scene };
    return checked;
  }

  // ---------------------------------------------------------------------------------------------------------
  // Fix suggestions: searched in slices once the drawing has been still for a moment, for the drawing it was
  // started on only; any edit drops it and the next refresh starts again.

  let suggestion: {
    key: string;
    state: 'searching' | 'done';
    value: TrackSuggestion | null;
    /** The centre line of the suggested track, as flat x, y pairs: drawn under the marks. */
    line: readonly number[];
  } | null = null;
  let searchTimer = 0;

  function stopSearch(): void {
    if (searchTimer && win) win.clearTimeout(searchTimer);
    searchTimer = 0;
  }

  function startSearch(key: string, issues: readonly TrackIssue[]): void {
    stopSearch();
    suggestion = { key, state: 'searching', value: null, line: [] };
    if (!win) return;
    const lanes = options.lanes();
    const search = searchSuggestion(points, lanes, issues);
    const step = () => {
      searchTimer = 0;
      const until = Date.now() + SUGGEST_SLICE_MS;
      for (;;) {
        const next = search.next();
        if (next.done) {
          const value = next.value;
          const line = value
            ? traceTrack({ points: value.points }, lanes).samples.flatMap((p) => [p.x, p.y])
            : [];
          suggestion = { key, state: 'done', value, line };
          schedule();
          return;
        }
        if (Date.now() >= until) break;
      }
      searchTimer = win.setTimeout(step, 0);
    };
    searchTimer = win.setTimeout(step, SUGGEST_DELAY_MS);
  }

  function showSuggestion(key: string, issues: readonly TrackIssue[]): typeof suggestion {
    const wanted =
      editable &&
      issues.length > 0 &&
      drag === null &&
      !issues.some((i) => i.code === 'POINT_COUNT');
    if (!wanted) {
      stopSearch();
      suggestion = null;
    } else if (suggestion?.key !== key) {
      startSearch(key, issues);
    }
    const current = suggestion?.key === key ? suggestion : null;
    // Out of the status area when there is nothing to suggest, so it is not read out.
    if (current === null) suggestBox.remove();
    else if (suggestBox.parentNode !== status) status.append(suggestBox);
    applyButton.hidden = current?.value == null;
    if (current) {
      suggestBox.dataset.state =
        current.state === 'searching' ? 'searching' : current.value ? 'found' : 'none';
      // One element per sentence: each is a whole message of the catalog.
      const sentences = suggestionText(current).map((text) => el(doc, 'span', '', text));
      suggestText.replaceChildren(
        ...sentences.flatMap((node, i) => (i === 0 ? [node] : [doc.createTextNode(' '), node])),
      );
    }
    return current;
  }

  /** The sentences that describe the suggestion. */
  function suggestionText(current: { state: string; value: TrackSuggestion | null }): string[] {
    const { value } = current;
    if (current.state === 'searching') return [t('superautorama.editor.suggest.searching')];
    if (!value) return [t('superautorama.editor.suggest.none', { max: MAX_CHANGES })];
    const [only] = value.changes;
    if (value.changes.length === 1 && only) {
      if (only.kind === 'move') {
        return [
          t(
            value.complete
              ? 'superautorama.editor.suggest.move'
              : 'superautorama.editor.suggest.movePartial',
            { number: only.index + 1 },
          ),
        ];
      }
      if (only.kind === 'remove') {
        return [
          t(
            value.complete
              ? 'superautorama.editor.suggest.remove'
              : 'superautorama.editor.suggest.removePartial',
            { number: only.index + 1 },
          ),
        ];
      }
      // The new point goes between the points that were `index` and `index + 1` (numbered from 1).
      return [
        t(
          value.complete
            ? 'superautorama.editor.suggest.add'
            : 'superautorama.editor.suggest.addPartial',
          { from: only.index, to: (only.index % points.length) + 1 },
        ),
      ];
    }
    const count = (kind: TrackChange['kind']): number =>
      value.changes.filter((change) => change.kind === kind).length;
    const moved = count('move');
    const added = count('add');
    const removed = count('remove');
    return [
      t('superautorama.editor.suggest.changes', { count: value.changes.length }),
      ...(moved > 0 ? [t('superautorama.editor.suggest.moveMany', { count: moved })] : []),
      ...(added > 0 ? [t('superautorama.editor.suggest.addMany', { count: added })] : []),
      ...(removed > 0 ? [t('superautorama.editor.suggest.removeMany', { count: removed })] : []),
      t(
        value.complete
          ? 'superautorama.editor.suggest.together'
          : 'superautorama.editor.suggest.togetherPartial',
      ),
    ];
  }

  let frame = 0;

  function draw(): void {
    frame = 0;
    if (shown === null) return;
    const { key, issues, scene } = check();
    const suggested = showSuggestion(key, issues);
    renderer.draw({
      width: TRACK_SPACE.width,
      height: TRACK_SPACE.height,
      background: COLORS.letterbox,
      layers: [
        ...(scene ? [scene.grass, scene.road, scene.bridges, scene.scenery] : [PLAIN_GRASS]),
        {
          name: 'overlays',
          shapes: [
            ...overlayShapes(points, scene?.track ?? null, editable ? issues : []),
            ...(suggested?.value ? suggestionShapes(suggested.value, suggested.line) : []),
          ],
          static: false,
        },
      ],
    });

    syncMarks(editable ? (scene?.track ?? null) : null);

    // A preset needs no checks; an empty drawing has nothing to say yet.
    status.hidden = !editable || points.length === 0;
    status.dataset.valid = String(issues.length === 0);
    if (issues.length === 0) {
      verdict.className = 'sa-ed-valid';
      verdict.textContent = t('superautorama.editor.valid', {
        length: Math.round(scene?.track.length ?? 0),
      });
      issueList.replaceChildren();
    } else {
      verdict.className = '';
      verdict.textContent = t('superautorama.editor.invalid');
      issueList.replaceChildren(
        ...issues.map((issue) => {
          const { key: messageKey, params } = issueMessage(issue);
          const item = el(doc, 'li', '', t(messageKey, params));
          item.dataset.code = issue.code;
          return item;
        }),
      );
    }
  }

  /** A button beside each crossing of the drawing, that switches it between a bridge and a flat crossing. */
  function syncMarks(track: TrackGeometry | null): void {
    const crossings = track?.crossings ?? [];
    while (marks.length < crossings.length) {
      const mark = el(doc, 'button', 'sa-ed-crossing');
      mark.type = 'button';
      mark.dataset.crossing = String(marks.length);
      mark.dataset.testid = 'superautorama-editor-crossing';
      marks.push(mark);
      handles.prepend(mark);
    }
    while (marks.length > crossings.length) marks.pop()?.remove();
    crossings.forEach((crossing, index) => {
      const mark = marks[index];
      if (!mark || !track) return;
      const [x, y] = crossingMarkSpot(track, crossing);
      const isFlat = flat.includes(index);
      mark.style.left = `${String((x / TRACK_SPACE.width) * 100)}%`;
      mark.style.top = `${String((y / TRACK_SPACE.height) * 100)}%`;
      mark.textContent = t(
        isFlat
          ? 'superautorama.editor.crossingFlatShort'
          : 'superautorama.editor.crossingBridgeShort',
      );
      mark.setAttribute('aria-pressed', String(isFlat));
      const label = t(
        isFlat ? 'superautorama.editor.crossingFlat' : 'superautorama.editor.crossingBridge',
        { number: index + 1 },
      );
      mark.setAttribute('aria-label', label);
      mark.title = label;
    });
    crossingHelp.hidden = crossings.length === 0;
  }

  function schedule(): void {
    if (frame || !win) return;
    frame = win.requestAnimationFrame(draw);
  }

  function render(): void {
    syncHandles();
    syncControls();
    schedule();
  }

  function apply(next: EditorPoint[], nextFlat: number[], nextSelected: number | null): void {
    points = next;
    flat = nextFlat;
    selected = nextSelected !== null && nextSelected < points.length ? nextSelected : null;
    if (shown?.kind === 'drawn') shown = { ...shown, points, flat };
    render();
  }

  /** Where the crossings of the last drawings asked about are (finding them builds the track). */
  const spots = new Map<string, { x: number; y: number }[] | null>();
  function spotsOf(of: readonly EditorPoint[]): { x: number; y: number }[] | null {
    const key = JSON.stringify([of, options.lanes()]);
    if (!spots.has(key)) {
      if (spots.size >= 4) spots.delete(spots.keys().next().value ?? '');
      spots.set(key, crossingSpots(of, options.lanes()));
    }
    return spots.get(key) ?? null;
  }

  /** The flat crossings of `from` carried to the drawing `next` an edit leaves. */
  function carried(from: HistoryStep, next: readonly EditorPoint[]): number[] {
    if (from.flat.length === 0 || next.length === 0) return [];
    if (samePoints(from.points, next)) return [...from.flat];
    return carryFlat(from.flat, spotsOf(from.points), spotsOf(next));
  }

  /** Keeps `step` for Undo; a new edit forgets what Redo could bring back. */
  function remember(step: HistoryStep): void {
    undoStack.push(step);
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
  }

  /**
   * Applies an edit of a drawn track; `emit` reports it and keeps the drawing before it for Undo (a drag reports
   * once, when it ends). An edit that changes no point is not kept.
   */
  function update(
    next: EditorPoint[],
    nextSelected: number | null,
    emit = true,
    nextFlat: number[] = carried({ points, flat, selected }, next),
  ): void {
    if (emit && (!samePoints(points, next) || !sameFlat(flat, nextFlat))) {
      remember({ points, flat, selected });
    }
    apply(next, nextFlat, nextSelected);
    if (emit) options.onTrack(points, flat);
  }

  /** Undo (`from` the undo stack) or Redo (`from` the redo stack): the current drawing goes on the other one. */
  function travel(from: HistoryStep[], to: HistoryStep[]): void {
    if (!editable || drag !== null) return;
    const step = from.pop();
    if (!step) return;
    to.push({ points, flat, selected });
    apply(step.points, step.flat, step.selected);
    options.onTrack(points, flat);
  }
  const undo = () => {
    travel(undoStack, redoStack);
  };
  const redo = () => {
    travel(redoStack, undoStack);
  };

  // ---------------------------------------------------------------------------------------------------------
  // Saving. A name that is already saved asks before it is replaced.

  let confirming = false;

  function setMessage(text: string, kind: 'info' | 'error' = 'info'): void {
    saveMessage.textContent = text;
    saveMessage.dataset.kind = kind;
    saveMessage.hidden = text === '';
  }

  function syncSaveBar(): void {
    const name = nameInput.value.trim();
    saveButton.hidden = confirming;
    replaceButton.hidden = !confirming;
    cancelButton.hidden = !confirming;
    saveButton.disabled = points.length === 0;
    removeSavedButton.disabled = confirming || saved.find(name) === undefined;
  }

  function store(): void {
    const name = nameInput.value.trim();
    confirming = false;
    switch (saved.save(name, points, flat)) {
      case 'saved':
        setMessage(t('superautorama.editor.saved', { name }));
        break;
      case 'full':
        setMessage(t('superautorama.editor.savedFull', { max: MAX_SAVED_TRACKS }), 'error');
        break;
      case 'invalid':
        setMessage(
          t('superautorama.editor.saveNeedsName', {
            min: TRACK_NAME_LENGTH.min,
            max: TRACK_NAME_LENGTH.max,
          }),
          'error',
        );
        break;
      case 'unavailable':
        setMessage(t('superautorama.editor.saveUnavailable'), 'error');
        break;
    }
    syncSaveBar();
  }

  saveButton.addEventListener(
    'click',
    () => {
      const name = nameInput.value.trim();
      if (name !== '' && saved.find(name)) {
        confirming = true;
        setMessage(t('superautorama.editor.replaceQuestion', { name }));
        syncSaveBar();
        replaceButton.focus();
        return;
      }
      store();
    },
    { signal },
  );
  replaceButton.addEventListener('click', store, { signal });
  cancelButton.addEventListener(
    'click',
    () => {
      confirming = false;
      setMessage('');
      syncSaveBar();
      saveButton.focus();
    },
    { signal },
  );
  removeSavedButton.addEventListener(
    'click',
    () => {
      const name = nameInput.value.trim();
      if (!saved.find(name)) return;
      saved.remove(name);
      setMessage(t('superautorama.editor.deleted', { name }));
      syncSaveBar();
    },
    { signal },
  );
  nameInput.addEventListener(
    'input',
    () => {
      confirming = false;
      setMessage('');
      syncSaveBar();
      options.onName(nameInput.value);
    },
    { signal },
  );

  // ---------------------------------------------------------------------------------------------------------
  // Input.

  const pointAt = (event: { clientX: number; clientY: number }) =>
    screenToSpace(event.clientX, event.clientY, stage.getBoundingClientRect());
  const handleIndex = (target: EventTarget | null): number | null => {
    const handle = target instanceof Element ? target.closest('.sa-ed-handle') : null;
    if (!(handle instanceof HTMLElement) || !handles.contains(handle)) return null;
    const index = Number(handle.dataset.index);
    return Number.isInteger(index) && index < points.length ? index : null;
  };
  const markIndex = (target: EventTarget | null): number | null => {
    const mark = target instanceof Element ? target.closest('.sa-ed-crossing') : null;
    if (!(mark instanceof HTMLElement) || !handles.contains(mark)) return null;
    const index = Number(mark.dataset.crossing);
    return Number.isInteger(index) ? index : null;
  };
  const focusHandle = (index: number | null) => {
    if (index !== null) buttons[index]?.focus();
  };

  // Click or tap on empty ground adds a point (a scroll gesture on touch cancels the pointer, so no click).
  stage.addEventListener(
    'click',
    (event) => {
      if (!editable || handleIndex(event.target) !== null || event.button !== 0) return;
      const crossing = markIndex(event.target);
      if (crossing !== null) {
        // A flat crossing the track no longer has (FLAT_MISSING) goes with it.
        const next = toggleFlat(flat, crossing).filter((index) => index < marks.length);
        update(points, selected, true, next);
        return;
      }
      const at = pointAt(event);
      if (!at) return;
      const added = addPoint(points, at);
      if (added) update(added.points, added.index);
    },
    { signal },
  );

  handles.addEventListener(
    'pointerdown',
    (event) => {
      const index = handleIndex(event.target);
      if (index === null || event.button !== 0) return;
      event.preventDefault();
      drag = {
        index,
        pointerId: event.pointerId,
        moved: false,
        before: { points, flat, selected },
      };
      selected = index;
      focusHandle(index);
      try {
        (event.target as Element).setPointerCapture(event.pointerId);
      } catch {
        // Without capture the drag still follows the pointer while it stays over the handle.
      }
      render();
    },
    { signal },
  );
  handles.addEventListener(
    'pointermove',
    (event) => {
      if (drag?.pointerId !== event.pointerId) return;
      const at = pointAt(event);
      if (!at) return;
      drag.moved = true;
      const next = movePoint(points, drag.index, at);
      update(next, drag.index, false, carried(drag.before, next));
    },
    { signal },
  );
  const endDrag = (event: PointerEvent) => {
    if (drag?.pointerId !== event.pointerId) return;
    const { moved, before } = drag;
    drag = null;
    if (moved && (!samePoints(before.points, points) || !sameFlat(before.flat, flat))) {
      remember(before);
      render();
    }
    if (moved) options.onTrack(points, flat);
    // The search waits for the drag to end.
    schedule();
  };
  handles.addEventListener('pointerup', endDrag, { signal });
  handles.addEventListener('pointercancel', endDrag, { signal });
  handles.addEventListener('lostpointercapture', endDrag, { signal });
  handles.addEventListener(
    'focusin',
    (event) => {
      const index = handleIndex(event.target);
      if (index !== null && index !== selected) {
        selected = index;
        render();
      }
    },
    { signal },
  );

  const removeSelected = () => {
    if (selected === null) return;
    const hadFocus = handles.contains(doc.activeElement);
    const next = deletePoint(points, selected);
    const neighbour = next.length === 0 ? null : (selected - 1 + next.length) % next.length;
    update(next, neighbour);
    if (hadFocus) focusHandle(neighbour);
  };

  handles.addEventListener(
    'keydown',
    (event) => {
      const index = handleIndex(event.target);
      if (index === null) return;
      const step = event.shiftKey ? NUDGE_BIG : 1;
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      };
      const move = moves[event.key];
      if (move) {
        event.preventDefault();
        update(nudgePoint(points, index, move[0], move[1]), index);
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        selected = index;
        removeSelected();
      } else if (event.key === 'Escape') {
        selected = null;
        render();
      }
    },
    { signal },
  );

  presetSelect.addEventListener(
    'change',
    () => {
      const value = presetSelect.value;
      presetSelect.value = '';
      if (value.startsWith(SAVED_PREFIX)) {
        const track = saved.find(value.slice(SAVED_PREFIX.length));
        if (!track) return;
        nameInput.value = track.name;
        options.onName(track.name);
        setMessage('');
        update([...track.points], null, true, [...track.flat]);
        return;
      }
      if (!(TRACK_PRESET_NAMES as readonly string[]).includes(value)) return;
      const preset = value as TrackPresetName;
      update(presetPoints(preset), null, true, presetFlat(preset));
    },
    { signal },
  );
  clearButton.addEventListener(
    'click',
    () => {
      update([], null, true, []);
    },
    { signal },
  );
  deleteButton.addEventListener('click', removeSelected, { signal });
  undoButton.addEventListener('click', undo, { signal });
  redoButton.addEventListener('click', redo, { signal });
  // Ctrl+Z (Cmd+Z) undoes; Ctrl+Y, Ctrl+Shift+Z (Cmd+Shift+Z) redo. A text field keeps its own undo.
  root.addEventListener(
    'keydown',
    (event) => {
      if (!editable || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select')) return;
      const key = event.key.toLowerCase();
      const action = key === 'z' ? (event.shiftKey ? redo : undo) : key === 'y' ? redo : null;
      if (!action) return;
      event.preventDefault();
      action();
    },
    { signal },
  );
  applyButton.addEventListener(
    'click',
    () => {
      const current = suggestion?.value;
      if (!current) return;
      const applied = applySuggestion(current);
      update(applied.points, applied.index);
    },
    { signal },
  );
  reverseButton.addEventListener(
    'click',
    () => {
      // The selected point keeps its place in the loop, so it moves to its mirrored index.
      const mirrored = selected === null || selected === 0 ? selected : points.length - selected;
      update(reverseDirection(points), mirrored);
    },
    { signal },
  );

  // The surface follows the width of the form.
  const onResize = () => {
    renderer.resize();
    schedule();
  };
  const observer =
    win && typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(onResize) : null;
  if (observer) observer.observe(stage);
  else if (win) win.addEventListener('resize', onResize, { signal });

  // A track saved or deleted here, in the other editor or in another tab.
  const unsubscribeSaved = saved.subscribe(() => {
    fillStartFrom();
    syncSaveBar();
  });
  fillStartFrom();

  return {
    root,
    show(track) {
      if (sameTrack(shown, track)) {
        if (track.kind === 'drawn' && nameInput.value !== track.name) nameInput.value = track.name;
        shown = track;
        render();
        return;
      }
      shown = track;
      editable = track.kind === 'drawn';
      points = track.kind === 'drawn' ? [...track.points] : presetPoints(track.preset);
      flat = track.kind === 'drawn' ? [...track.flat] : presetFlat(track.preset);
      nameInput.value = track.kind === 'drawn' ? track.name : '';
      selected = null;
      drag = null;
      undoStack.length = 0;
      redoStack.length = 0;
      confirming = false;
      setMessage('');
      stopSearch();
      suggestion = null;
      render();
    },
    refresh: render,
    destroy() {
      unsubscribeSaved();
      listening.abort();
      observer?.disconnect();
      if (frame && win) win.cancelAnimationFrame(frame);
      frame = 0;
      stopSearch();
      renderer.destroy();
      root.remove();
    },
  };
}
