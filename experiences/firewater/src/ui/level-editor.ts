// The `levels` field editor of the room-creation form (GDD §7, "Level editor"; SDK configuration field editors,
// ADR-0017): the room's own levels in play order, after the built-in ones, each added new, as a copy of a built-in
// level, from the levels saved in this browser or from a file, and edited on the board below. Every level is checked
// with `validateLevel`, and the list with the room's rules (Start level, the size of the request). A saved level is copied into the
// field, so the room never depends on the browser's store. It only fills the field: it runs in the creator's browser,
// and the server validates the configuration again.
import type { ConfigEditorContext } from '@vuoo/experience-sdk/client';
import { formatNumber } from '@vuoo/i18n';

import { LEVEL_NAME_KEYS, type FirewaterKey } from '../catalogs.js';
import {
  BUILT_IN_LEVEL_COUNT,
  CUSTOM_LEVELS,
  START_LEVELS,
  type CustomLevel,
} from '../contracts.js';
import { validateLevel } from '../rules/level.js';
import { BUILT_IN_LEVELS } from '../rules/levels/index.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { BOARD_CSS, createLevelBoard } from './level-board.js';
import {
  blankLevel,
  copyLevel,
  freeLevelId,
  levelsBytes,
  LEVELS_BYTE_BUDGET,
  parseImportedLevels,
  parseLevelsValue,
  toLevelsValue,
  type Translate,
} from './level-editor-model.js';
import type { Renderer } from './renderer.js';
import { createSavedLevelStore, MAX_SAVED_LEVELS, type SaveOutcome } from './saved-levels.js';
import { levelTitle } from './text.js';

const CSS = `
.fw-ed-intro { margin: 0; opacity: 0.85; }
.fw-ed-levels { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
.fw-ed-level { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px;
  border: 1px solid rgba(127,127,127,0.35); cursor: pointer; }
.fw-ed-level[data-selected='true'] { border-color: #2f6fde; box-shadow: inset 4px 0 0 #2f6fde; }
.fw-ed-level[data-valid='false'] .fw-ed-level-number::after { content: ' ⚠'; color: #d93025; }
.fw-ed-level-number { font-weight: 700; min-width: 5.5em; }
.fw-ed-level-name { flex: 1 1 10em; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.fw-ed-level button { min-width: 36px; }
.fw-ed-actions, .fw-ed-save { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.fw-ed-size { margin-left: auto; opacity: 0.8; font-variant-numeric: tabular-nums; }
.fw-ed-size[data-over='true'] { color: #d93025; opacity: 1; font-weight: 600; }
.fw-ed-summary p { margin: 0; }
.fw-ed-message { margin: 0; opacity: 0.85; }
`;

const NEW = 'new';
const BUILT_IN_PREFIX = 'builtin:';
const SAVED_PREFIX = 'saved:';

export interface LevelsEditorOptions {
  /** The board's renderer; tests pass a fake. Default: the big screen's canvas renderer. */
  readonly createRenderer?: (doc: Document) => Renderer;
  /** Hands the creator a file; tests pass a fake. Default: a download from the page. */
  readonly download?: (fileName: string, text: string) => void;
}

/** A file download from the page, without any network. */
function downloadFile(doc: Document, fileName: string, text: string): void {
  const win = doc.defaultView;
  if (!win) return;
  const url = win.URL.createObjectURL(new win.Blob([text], { type: 'application/json' }));
  const link = doc.createElement('a');
  link.href = url;
  link.download = fileName;
  link.hidden = true;
  doc.body.append(link);
  link.click();
  link.remove();
  win.setTimeout(() => {
    win.URL.revokeObjectURL(url);
  }, 0);
}

/** Mounts the editor in `element`; returns the unmount function that removes everything it created. */
export function mountLevelsEditor(
  element: HTMLElement,
  context: ConfigEditorContext,
  options: LevelsEditorOptions = {},
): () => void {
  const doc = element.ownerDocument;
  const t: Translate = (key, params) => context.t(key, params);
  const { locale } = context;
  const listening = new AbortController();
  const { signal } = listening;
  const saved = createSavedLevelStore(doc.defaultView, locale);
  const download =
    options.download ??
    ((name: string, text: string) => {
      downloadFile(doc, name, text);
    });

  let levels: CustomLevel[] = parseLevelsValue(context.value);
  let selected: number | null = levels.length > 0 ? 0 : null;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (text: string, testId: string) => {
    const node = el('button', '', text);
    node.type = 'button';
    node.dataset.testid = testId;
    return node;
  };

  const style = el('style');
  style.textContent = BOARD_CSS + CSS;
  const root = el('div', 'fw-editor');
  root.dataset.testid = 'firewater-levels-editor';

  const intro = el('p', 'fw-ed-intro', t('firewater.editor.intro'));
  intro.dataset.testid = 'firewater-levels-intro';

  const list = el('ol', 'fw-ed-levels');
  list.setAttribute('aria-label', t('firewater.editor.levels'));
  list.dataset.testid = 'firewater-levels-list';

  const actions = el('div', 'fw-ed-actions');
  const addSelect = el('select');
  addSelect.dataset.testid = 'firewater-levels-add';
  addSelect.setAttribute('aria-label', t('firewater.editor.add'));
  const importButton = button(t('firewater.editor.import'), 'firewater-levels-import');
  const fileInput = el('input');
  fileInput.type = 'file';
  fileInput.accept = 'application/json,.json';
  fileInput.hidden = true;
  fileInput.dataset.testid = 'firewater-levels-file';
  const exportButton = button(t('firewater.editor.export'), 'firewater-levels-export');
  const size = el('span', 'fw-ed-size');
  size.dataset.testid = 'firewater-levels-size';
  actions.append(addSelect, importButton, fileInput, exportButton, size);

  const message = el('p', 'fw-ed-message');
  message.setAttribute('aria-live', 'polite');
  message.dataset.testid = 'firewater-levels-message';

  const summary = el('div', 'fw-ed-summary');
  summary.setAttribute('role', 'status');
  summary.dataset.testid = 'firewater-levels-summary';

  const board = createLevelBoard(doc, {
    t,
    locale,
    createRenderer: options.createRenderer ?? createCanvas2dRenderer,
    onChange(level) {
      if (selected === null) return;
      const index = selected;
      levels = levels.map((current, i) => (i === index ? level : current));
      emit();
      renderRows();
      renderSummary();
      renderSave();
    },
  });

  const saveBar = el('div', 'fw-ed-save');
  const saveButton = button(t('firewater.editor.save'), 'firewater-levels-save');
  const forgetButton = button('', 'firewater-levels-forget');
  saveBar.append(saveButton, forgetButton);

  // The checks of the whole list come last, before the form's next fields: as they change, the board stays put.
  root.append(intro, list, actions, board.root, saveBar, message, summary);
  element.append(style, root);

  // -------------------------------------------------------------------------------------------------------------
  // Rendering.

  const values = () => context.getValues();
  /** A custom level's number in the room: it plays after the built-in levels. */
  const roomNumber = (index: number) => BUILT_IN_LEVEL_COUNT + index + 1;
  const invalid = (level: CustomLevel) =>
    level.name.trim().length === 0 || validateLevel(level).length > 0;

  function option(value: string, text: string): HTMLOptionElement {
    const node = el('option', '', text);
    node.value = value;
    return node;
  }

  function renderAdd(): void {
    const placeholder = option('', t('firewater.editor.add'));
    const builtIn = el('optgroup');
    builtIn.label = t('firewater.editor.copyBuiltIn');
    builtIn.append(
      ...BUILT_IN_LEVELS.map((_, index) =>
        option(`${BUILT_IN_PREFIX}${String(index)}`, levelTitle(t, BUILT_IN_LEVELS, index)),
      ),
    );
    const savedLevels = saved.list();
    const savedGroup = el('optgroup');
    savedGroup.label = t('firewater.editor.savedLevels');
    savedGroup.append(
      ...savedLevels.map((level) => option(`${SAVED_PREFIX}${level.name}`, level.name)),
    );
    addSelect.replaceChildren(
      placeholder,
      option(NEW, t('firewater.editor.newLevel')),
      builtIn,
      ...(savedLevels.length > 0 ? [savedGroup] : []),
    );
    addSelect.value = '';
    const full = levels.length >= CUSTOM_LEVELS.max;
    addSelect.disabled = full;
    importButton.disabled = full;
    exportButton.disabled = levels.length === 0;
  }

  function rowButton(text: string, key: Parameters<Translate>[0], control: string, index: number) {
    const node = button(text, `firewater-levels-${control}-${String(index)}`);
    node.dataset.index = String(index);
    node.dataset.control = control;
    const label = t(key, { number: roomNumber(index) });
    node.setAttribute('aria-label', label);
    node.title = label;
    return node;
  }

  function renderRows(): void {
    list.replaceChildren(
      ...levels.map((level, index) => {
        const row = el('li', 'fw-ed-level');
        row.dataset.index = String(index);
        row.dataset.selected = String(index === selected);
        row.dataset.valid = String(!invalid(level));
        row.dataset.testid = `firewater-levels-row-${String(index)}`;
        if (index === selected) row.setAttribute('aria-current', 'true');
        const up = rowButton('↑', 'firewater.editor.up', 'up', index);
        up.disabled = index === 0;
        const down = rowButton('↓', 'firewater.editor.down', 'down', index);
        down.disabled = index === levels.length - 1;
        const select = rowButton(
          t('firewater.editor.edit'),
          'firewater.editor.editLevel',
          'select',
          index,
        );
        row.append(
          el(
            'span',
            'fw-ed-level-number',
            t('firewater.level.number', { number: roomNumber(index) }),
          ),
          el('span', 'fw-ed-level-name', level.name.trim() || t('firewater.editor.unnamed')),
          select,
          up,
          down,
          rowButton('✕', 'firewater.editor.remove', 'remove', index),
        );
        return row;
      }),
    );
  }

  function renderSummary(): void {
    const problems: string[] = [];
    const start = values().startLevel;
    const startIndex =
      typeof start === 'string' ? (START_LEVELS as readonly string[]).indexOf(start) : 0;
    const count = BUILT_IN_LEVEL_COUNT + levels.length;
    if (startIndex >= count) {
      problems.push(t('firewater.editor.startBeyond', { start: startIndex + 1, count }));
    }
    levels.forEach((level, index) => {
      if (invalid(level))
        problems.push(t('firewater.editor.levelHasIssues', { number: roomNumber(index) }));
    });
    const bytes = levelsBytes(levels);
    const over = bytes > LEVELS_BYTE_BUDGET;
    if (over) problems.push(t('firewater.editor.tooBig'));
    const kb = (value: number) =>
      formatNumber(locale, value / 1000, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    size.textContent = t('firewater.editor.size', {
      size: kb(levels.length === 0 ? 0 : bytes),
      max: kb(LEVELS_BYTE_BUDGET),
    });
    size.dataset.over = String(over);

    summary.hidden = levels.length === 0 && problems.length === 0;
    summary.dataset.valid = String(problems.length === 0);
    if (problems.length === 0) {
      summary.replaceChildren(
        el('p', 'fw-ed-valid', t('firewater.editor.ready', { count: levels.length })),
      );
      return;
    }
    const items = el('ul', 'fw-ed-issues');
    items.append(...problems.map((text) => el('li', '', text)));
    summary.replaceChildren(el('p', '', t('firewater.editor.notReady')), items);
  }

  function renderSave(): void {
    const level = selected === null ? undefined : levels[selected];
    saveBar.hidden = level === undefined;
    if (!level) return;
    const existing = saved.find(level.name);
    forgetButton.hidden = existing === undefined;
    forgetButton.textContent = t('firewater.editor.forget', { name: level.name.trim() });
  }

  function renderBoard(): void {
    const level = selected === null ? undefined : levels[selected];
    board.root.hidden = level === undefined;
    if (level && selected !== null) board.show(level, selected);
  }

  function render(): void {
    renderAdd();
    renderRows();
    renderSummary();
    renderSave();
    renderBoard();
  }

  function emit(): void {
    context.onChange(toLevelsValue(levels));
  }

  function change(next: CustomLevel[], nextSelected: number | null): void {
    levels = next;
    selected =
      nextSelected === null || levels.length === 0
        ? null
        : Math.min(Math.max(nextSelected, 0), levels.length - 1);
    emit();
    render();
  }

  function say(text: string): void {
    message.textContent = text;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Input.

  addSelect.addEventListener(
    'change',
    () => {
      const value = addSelect.value;
      addSelect.value = '';
      if (levels.length >= CUSTOM_LEVELS.max) return;
      const id = freeLevelId(levels);
      let level: CustomLevel | null = null;
      if (value === NEW) {
        level = blankLevel(id, t('firewater.editor.defaultName', { number: levels.length + 1 }));
      } else if (value.startsWith(BUILT_IN_PREFIX)) {
        const index = Number(value.slice(BUILT_IN_PREFIX.length));
        const source = BUILT_IN_LEVELS[index];
        const names: Readonly<Record<string, FirewaterKey | undefined>> = LEVEL_NAME_KEYS;
        const nameKey = source === undefined ? undefined : names[source.id];
        const name = nameKey ? t(nameKey) : t('firewater.level.number', { number: index + 1 });
        if (source) level = copyLevel(source, id, name);
      } else if (value.startsWith(SAVED_PREFIX)) {
        const source = saved.find(value.slice(SAVED_PREFIX.length));
        if (source) level = copyLevel(source, id, source.name);
      }
      if (!level) return;
      say('');
      change([...levels, level], levels.length);
    },
    { signal },
  );

  list.addEventListener(
    'click',
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const row = target?.closest<HTMLElement>('[data-index]');
      if (!row || !list.contains(row)) return;
      const index = Number(row.dataset.index);
      if (!Number.isInteger(index) || index >= levels.length) return;
      const control = target?.closest<HTMLElement>('[data-control]')?.dataset.control;
      const swap = (from: number, to: number) => {
        const next = [...levels];
        const [moved] = next.splice(from, 1);
        if (!moved) return;
        next.splice(to, 0, moved);
        change(next, to);
      };
      if (control === 'up' && index > 0) swap(index, index - 1);
      else if (control === 'down' && index < levels.length - 1) swap(index, index + 1);
      else if (control === 'remove') {
        const next = levels.filter((_, i) => i !== index);
        const after = selected === null ? null : selected > index ? selected - 1 : selected;
        change(next, after === null ? null : Math.min(after, next.length - 1));
      } else if (index !== selected) {
        selected = index;
        render();
      }
    },
    { signal },
  );

  importButton.addEventListener(
    'click',
    () => {
      fileInput.click();
    },
    { signal },
  );

  fileInput.addEventListener(
    'change',
    () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (!file) return;
      file
        .text()
        .then((text) => {
          if (signal.aborted) return;
          let value: unknown;
          try {
            value = JSON.parse(text);
          } catch {
            value = null;
          }
          const found = parseImportedLevels(value, (n) =>
            t('firewater.editor.importedName', { number: n }),
          );
          if (found.length === 0) {
            say(t('firewater.editor.importNone'));
            return;
          }
          const room = CUSTOM_LEVELS.max - levels.length;
          const added: CustomLevel[] = [];
          for (const level of found.slice(0, room)) {
            added.push({ ...level, id: freeLevelId([...levels, ...added]) });
          }
          say(
            found.length > room
              ? t('firewater.editor.importSome', { count: added.length, max: CUSTOM_LEVELS.max })
              : t('firewater.editor.imported', { count: added.length }),
          );
          change([...levels, ...added], levels.length);
        })
        .catch(() => {
          say(t('firewater.editor.importNone'));
        });
    },
    { signal },
  );

  exportButton.addEventListener(
    'click',
    () => {
      if (levels.length === 0) return;
      download('fire-x-water-levels.json', `${JSON.stringify(levels, null, 2)}\n`);
    },
    { signal },
  );

  const SAVE_MESSAGES: Readonly<Record<SaveOutcome, Parameters<Translate>[0]>> = {
    saved: 'firewater.editor.saved',
    full: 'firewater.editor.saveFull',
    invalid: 'firewater.editor.saveInvalid',
    unavailable: 'firewater.editor.saveUnavailable',
  };

  saveButton.addEventListener(
    'click',
    () => {
      const level = selected === null ? undefined : levels[selected];
      if (!level) return;
      const outcome = saved.save({ ...level, name: level.name.trim() });
      say(t(SAVE_MESSAGES[outcome], { name: level.name.trim(), max: MAX_SAVED_LEVELS }));
    },
    { signal },
  );

  forgetButton.addEventListener(
    'click',
    () => {
      const level = selected === null ? undefined : levels[selected];
      if (!level) return;
      saved.remove(level.name);
      say(t('firewater.editor.forgotten', { name: level.name.trim() }));
    },
    { signal },
  );

  // Levels and Start level change the checks of the list.
  const unsubscribe = context.subscribe(() => {
    renderSummary();
  });
  // A level saved or deleted, here or in another tab: the add list and the save bar follow.
  const unsubscribeSaved = saved.subscribe(() => {
    renderAdd();
    renderSave();
  });

  render();

  return () => {
    unsubscribe();
    unsubscribeSaved();
    listening.abort();
    board.destroy();
    style.remove();
    root.remove();
  };
}
