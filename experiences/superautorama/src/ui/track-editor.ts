// The `track` field editor of the room-creation form (GDD §6, "Track editor"; SDK configuration field editors,
// ADR-0017). The researcher draws the custom track on a live preview with the real look; every change is checked
// with `validateTrack` and the issues are listed in the form's language and marked on the preview. It only fills
// the field: it runs in the creator's browser, and the server validates the configuration again.
import type { ConfigEditorContext } from '@vuoo/experience-sdk/client';
import { formatNumber } from '@vuoo/i18n';

import { TRACK_PRESET_NAMES, TRACK_SPACE, type TrackPresetName } from '../contracts.js';
import {
  sampleAt,
  TRACK_LIMITS,
  validateTrack,
  type TrackGeometry,
  type TrackIssue,
} from '../rules/track.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { el, type Translate } from './dom.js';
import type { Renderer } from './renderer.js';
import { buildStaticScene, COLORS, type Layer, type Shape, type StaticScene } from './scene.js';
import {
  addPoint,
  deletePoint,
  isCustomSelected,
  issueMessage,
  lanesOf,
  movePoint,
  nudgePoint,
  parseTrackValue,
  presetPoints,
  previewGeometry,
  reverseDirection,
  screenToSpace,
  toTrackValue,
  type EditorPoint,
} from './track-editor-model.js';
import { applySuggestion, searchSuggestion, type TrackSuggestion } from './track-editor-suggest.js';

const CSS = `
.sa-editor { display: flex; flex-direction: column; gap: 10px; font: inherit; color: inherit; }
.sa-editor [hidden] { display: none !important; }
.sa-ed-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sa-ed-toolbar label { display: inline-flex; align-items: center; gap: 6px; }
.sa-ed-toolbar select, .sa-ed-toolbar button, .sa-ed-suggest button { font: inherit; color: inherit; background: transparent;
  border: 1px solid rgba(127,127,127,0.6); border-radius: 8px; padding: 6px 10px; min-height: 36px; cursor: pointer; }
.sa-ed-toolbar option { color: #1d2024; background: #ffffff; }
.sa-ed-toolbar button:disabled { opacity: 0.45; cursor: default; }
.sa-ed-count { margin-left: auto; opacity: 0.8; font-variant-numeric: tabular-nums; }
.sa-ed-notice { margin: 0; padding: 8px 12px; border-radius: 8px; background: #fff4ce; color: #3d3000;
  border-left: 4px solid #e0a800; }
.sa-ed-stage { position: relative; width: 100%; aspect-ratio: 16 / 9; overflow: hidden; border-radius: 10px;
  background: ${COLORS.letterbox}; cursor: crosshair; touch-action: manipulation; user-select: none; }
.sa-ed-stage .sa-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.sa-ed-handles { position: absolute; inset: 0; }
.sa-ed-handle { position: absolute; width: 26px; height: 26px; margin: -13px 0 0 -13px; padding: 0;
  border-radius: 50%; border: 2px solid #14161a; background: #ffffff; color: #14161a; cursor: grab;
  font: 700 11px/22px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; text-align: center;
  touch-action: none; box-shadow: 0 1px 3px rgba(0,0,0,0.45); }
.sa-ed-handle[data-start='true'] { background: #14161a; color: #ffffff; border-color: #ffd400; }
.sa-ed-handle[data-selected='true'] { outline: 3px solid #2f6fde; outline-offset: 2px; z-index: 1; }
.sa-ed-handle:focus-visible { outline: 3px solid #2f6fde; outline-offset: 2px; }
.sa-ed-handle:active { cursor: grabbing; }
@media (pointer: coarse) {
  .sa-ed-handle { width: 34px; height: 34px; margin: -17px 0 0 -17px; line-height: 30px; font-size: 13px; }
}
.sa-ed-help { margin: 0; opacity: 0.8; font-size: 0.92em; }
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

/** The editor's marks over the preview: control polygon, race direction and the places of the issues. */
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

/** The suggested change over the preview: a green mark where the point goes, with dashed lines to it. */
function suggestionShapes(points: readonly EditorPoint[], suggestion: TrackSuggestion): Shape[] {
  const target = suggestion.kind === 'move' ? suggestion.to : suggestion.at;
  const from =
    suggestion.kind === 'move'
      ? [points[suggestion.index]]
      : [points[suggestion.after], points[(suggestion.after + 1) % points.length]];
  const shapes: Shape[] = [];
  for (const point of from) {
    if (!point) continue;
    const line = [point[0], point[1], target[0], target[1]];
    shapes.push(
      {
        kind: 'polyline',
        points: line,
        closed: false,
        stroke: { color: MARK.suggestEdge, width: 7 },
      },
      {
        kind: 'polyline',
        points: line,
        closed: false,
        stroke: { color: MARK.suggest, width: 4, dash: [12, 8] },
      },
    );
  }
  shapes.push(
    {
      kind: 'circle',
      x: target[0],
      y: target[1],
      r: 20,
      stroke: { color: MARK.suggestEdge, width: 9 },
    },
    {
      kind: 'circle',
      x: target[0],
      y: target[1],
      r: 20,
      stroke: { color: MARK.suggest, width: 5 },
    },
    { kind: 'circle', x: target[0], y: target[1], r: 6, fill: MARK.suggest },
  );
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

/** Mounts the editor in `element`; returns the unmount function that removes everything it created. */
export function mountTrackEditor(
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

  let points: EditorPoint[] = parseTrackValue(context.value);
  let selected: number | null = null;
  let drag: { index: number; pointerId: number; moved: boolean } | null = null;

  const style = el(doc, 'style');
  style.textContent = CSS;
  const root = el(doc, 'div', 'sa-editor');
  root.dataset.testid = 'superautorama-track-editor';

  // Toolbar.
  const toolbar = el(doc, 'div', 'sa-ed-toolbar');
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', t('superautorama.editor.toolbar'));
  const presetLabel = el(doc, 'label', '', t('superautorama.editor.startFrom'));
  const presetSelect = el(doc, 'select');
  presetSelect.dataset.testid = 'superautorama-editor-preset';
  const option = (value: string, text: string) => {
    const node = el(doc, 'option', '', text);
    node.value = value;
    return node;
  };
  presetSelect.append(
    option('', t('superautorama.editor.startFromPlaceholder')),
    ...TRACK_PRESET_NAMES.map((name) => option(name, t(`superautorama.editor.preset.${name}`))),
  );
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
  const count = el(doc, 'span', 'sa-ed-count');
  count.setAttribute('aria-live', 'polite');
  toolbar.append(presetLabel, clearButton, deleteButton, reverseButton, count);

  const notice = el(doc, 'p', 'sa-ed-notice', t('superautorama.editor.notCustom'));
  notice.dataset.testid = 'superautorama-editor-notice';

  // The preview: the real track drawn by the game's renderer, with the point handles on top.
  const stage = el(doc, 'div', 'sa-ed-stage');
  stage.dataset.testid = 'superautorama-editor-stage';
  stage.setAttribute('role', 'group');
  stage.setAttribute('aria-label', t('superautorama.editor.stage'));
  const renderer = createRenderer(doc);
  renderer.mount(stage);
  const handles = el(doc, 'div', 'sa-ed-handles');
  stage.append(handles);

  const help = el(doc, 'p', 'sa-ed-help', t('superautorama.editor.help'));
  const keyboardHelp = el(doc, 'p', 'sa-ed-help', t('superautorama.editor.keyboardHelp'));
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

  root.append(toolbar, notice, stage, help, keyboardHelp, status);
  element.append(style, root);

  // ---------------------------------------------------------------------------------------------------------
  // Rendering. The handles and the toolbar follow every change at once; validation and the preview, which cost
  // a few milliseconds, run once per animation frame.

  const buttons: HTMLButtonElement[] = [];

  function syncHandles(): void {
    while (buttons.length < points.length) {
      const handle = el(doc, 'button', 'sa-ed-handle');
      handle.type = 'button';
      handle.dataset.index = String(buttons.length);
      buttons.push(handle);
      handles.append(handle);
    }
    while (buttons.length > points.length) buttons.pop()?.remove();
    points.forEach(([x, y], index) => {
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
    const full = points.length >= TRACK_LIMITS.maxPoints;
    count.textContent = full
      ? t('superautorama.editor.full', { max: TRACK_LIMITS.maxPoints })
      : t('superautorama.editor.pointCount', { count: points.length });
    clearButton.disabled = points.length === 0;
    deleteButton.disabled = selected === null;
    reverseButton.disabled = points.length < 3;
    notice.hidden = isCustomSelected(context.getValues());
  }

  /** Validation and static layers of the last points and lanes drawn: a resize or another field reuses them. */
  let checked: { key: string; issues: TrackIssue[]; scene: StaticScene | null } | null = null;

  function check(): { key: string; issues: TrackIssue[]; scene: StaticScene | null } {
    const lanes = lanesOf(context.getValues());
    const key = JSON.stringify([points, lanes]);
    if (checked?.key === key) return checked;
    const issues = validateTrack({ points }, lanes);
    const track = previewGeometry(points, lanes, issues);
    let scene: StaticScene | null;
    try {
      scene = track ? buildStaticScene(track) : null;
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
  } | null = null;
  let searchTimer = 0;

  function stopSearch(): void {
    if (searchTimer && win) win.clearTimeout(searchTimer);
    searchTimer = 0;
  }

  function startSearch(key: string, issues: readonly TrackIssue[]): void {
    stopSearch();
    suggestion = { key, state: 'searching', value: null };
    if (!win) return;
    const lanes = lanesOf(context.getValues());
    const search = searchSuggestion(points, lanes, issues);
    const step = () => {
      searchTimer = 0;
      const until = Date.now() + SUGGEST_SLICE_MS;
      for (;;) {
        const next = search.next();
        if (next.done) {
          suggestion = { key, state: 'done', value: next.value };
          schedule();
          return;
        }
        if (Date.now() >= until) break;
      }
      searchTimer = win.setTimeout(step, 0);
    };
    searchTimer = win.setTimeout(step, SUGGEST_DELAY_MS);
  }

  function showSuggestion(key: string, issues: readonly TrackIssue[]): TrackSuggestion | null {
    const wanted =
      issues.length > 0 && drag === null && !issues.some((i) => i.code === 'POINT_COUNT');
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
      suggestText.textContent = suggestionText(current);
    }
    return current?.value ?? null;
  }

  function suggestionText(current: { state: string; value: TrackSuggestion | null }): string {
    const { value } = current;
    if (current.state === 'searching') return t('superautorama.editor.suggest.searching');
    if (!value) return t('superautorama.editor.suggest.none');
    if (value.kind === 'move') {
      return t(
        value.complete
          ? 'superautorama.editor.suggest.move'
          : 'superautorama.editor.suggest.movePartial',
        { number: value.index + 1 },
      );
    }
    return t(
      value.complete
        ? 'superautorama.editor.suggest.add'
        : 'superautorama.editor.suggest.addPartial',
      {
        from: value.after + 1,
        to: ((value.after + 1) % points.length) + 1,
      },
    );
  }

  let frame = 0;

  function refresh(): void {
    frame = 0;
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
            ...overlayShapes(points, scene?.track ?? null, issues),
            ...(suggested ? suggestionShapes(points, suggested) : []),
          ],
          static: false,
        },
      ],
    });

    // With no points and another track selected, the editor has nothing to say.
    status.hidden = points.length === 0 && !isCustomSelected(context.getValues());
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

  function schedule(): void {
    if (frame || !win) return;
    frame = win.requestAnimationFrame(refresh);
  }

  function render(): void {
    syncHandles();
    syncControls();
    schedule();
  }

  /** Applies an edit; `emit` puts the result in the form (a drag emits once, when it ends). */
  function update(next: EditorPoint[], nextSelected: number | null, emit = true): void {
    points = next;
    selected = nextSelected !== null && nextSelected < points.length ? nextSelected : null;
    render();
    if (emit) context.onChange(toTrackValue(points));
  }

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
  const focusHandle = (index: number | null) => {
    if (index !== null) buttons[index]?.focus();
  };

  // Click or tap on empty ground adds a point (a scroll gesture on touch cancels the pointer, so no click).
  stage.addEventListener(
    'click',
    (event) => {
      if (handleIndex(event.target) !== null || event.button !== 0) return;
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
      drag = { index, pointerId: event.pointerId, moved: false };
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
      update(movePoint(points, drag.index, at), drag.index, false);
    },
    { signal },
  );
  const endDrag = (event: PointerEvent) => {
    if (drag?.pointerId !== event.pointerId) return;
    const { moved } = drag;
    drag = null;
    if (moved) context.onChange(toTrackValue(points));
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
      const name = presetSelect.value;
      presetSelect.value = '';
      if (!(TRACK_PRESET_NAMES as readonly string[]).includes(name)) return;
      update(presetPoints(name as TrackPresetName), null);
    },
    { signal },
  );
  clearButton.addEventListener(
    'click',
    () => {
      update([], null);
    },
    { signal },
  );
  deleteButton.addEventListener('click', removeSelected, { signal });
  applyButton.addEventListener(
    'click',
    () => {
      const current = suggestion?.value;
      if (!current) return;
      const applied = applySuggestion(points, current);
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

  // Lanes change the width of the track and Track says whether the drawing is used.
  const unsubscribe = context.subscribe(render);

  render();

  return () => {
    unsubscribe();
    listening.abort();
    observer?.disconnect();
    if (frame && win) win.cancelAnimationFrame(frame);
    frame = 0;
    stopSearch();
    renderer.destroy();
    style.remove();
    root.remove();
  };
}
