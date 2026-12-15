// The `cup` field editor of the room-creation form (GDD §6, "Cup editor"; GDD §14): the rounds of a cup in race order,
// each a preset, a saved track or a new drawing, with the selected round previewed on the drawing board below. A saved
// track is copied into its round, so the room never depends on the browser's store. Every drawn round is checked with
// `validateTrack` for the form's lanes. It only fills the field; the server validates the configuration again.
import type { ConfigEditorContext } from '@vuoo/experience-sdk/client';

import { CUP_ROUNDS, TRACK_PRESET_NAMES, type TrackPresetName } from '../contracts.js';
import { validateTrack, type TrackIssue } from '../rules/track.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { el, type Translate } from './dom.js';
import type { Renderer } from './renderer.js';
import { createSavedTrackStore, savedTrackName } from './saved-tracks.js';
import { BOARD_CSS, createTrackBoard, type BoardTrack } from './track-board.js';
import {
  issueMessage,
  difficultyOf,
  lanesOf,
  parseCupValue,
  toCupValue,
  trackChoiceOf,
  type EditorRound,
} from './track-editor-model.js';

const CSS = `
.sa-cup-rounds { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
.sa-cup-round { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px;
  border: 1px solid rgba(127,127,127,0.35); }
.sa-cup-round[data-selected='true'] { border-color: #2f6fde; box-shadow: inset 4px 0 0 #2f6fde; }
.sa-cup-round[data-valid='false'] .sa-cup-number::after { content: ' ⚠'; color: #d93025; }
.sa-cup-number { font-weight: 700; min-width: 6.5em; }
.sa-cup-round select { flex: 1 1 12em; min-width: 0; }
.sa-cup-round button { min-width: 36px; }
.sa-cup-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.sa-cup-limits { opacity: 0.8; }
.sa-cup-summary p { margin: 0; }
.sa-cup-summary h4 { margin: 6px 0 2px; font-size: 1em; }
`;

const OWN = 'own';
const NEW = 'new';
const PRESET_PREFIX = 'preset:';
const SAVED_PREFIX = 'saved:';

/** Mounts the editor in `element`; returns the unmount function that removes everything it created. */
export function mountCupEditor(
  element: HTMLElement,
  context: ConfigEditorContext,
  createRenderer: (doc: Document) => Renderer = createCanvas2dRenderer,
): () => void {
  const doc = element.ownerDocument;
  const t: Translate = (key, params) => context.t(key, params);
  const listening = new AbortController();
  const { signal } = listening;
  const saved = createSavedTrackStore(doc.defaultView, context.locale);

  let rounds: EditorRound[] = parseCupValue(context.value);
  let selected: number | null = rounds.length > 0 ? 0 : null;

  const style = el(doc, 'style');
  style.textContent = BOARD_CSS + CSS;
  const root = el(doc, 'div', 'sa-editor');
  root.dataset.testid = 'superautorama-cup-editor';

  // Rounds in the field while Track is not Cup: the room would be refused with them.
  const notice = el(doc, 'p', 'sa-ed-notice');
  notice.dataset.testid = 'superautorama-cup-notice';
  const noticeText = el(doc, 'span', '', t('superautorama.cupEditor.notCup'));
  const clearButton = el(doc, 'button', '', t('superautorama.cupEditor.clear'));
  clearButton.type = 'button';
  clearButton.dataset.testid = 'superautorama-cup-clear';
  notice.append(noticeText, clearButton);
  // While Track is not Cup the rounds do not apply: only a line on how to get them.
  const idle = el(doc, 'p', 'sa-ed-caption', t('superautorama.cupEditor.chooseCup'));
  idle.dataset.testid = 'superautorama-cup-idle';

  const list = el(doc, 'ol', 'sa-cup-rounds');
  list.setAttribute('aria-label', t('superautorama.cupEditor.rounds'));
  list.dataset.testid = 'superautorama-cup-rounds';

  const actions = el(doc, 'div', 'sa-cup-actions');
  const addButton = el(doc, 'button', '', t('superautorama.cupEditor.add'));
  addButton.type = 'button';
  addButton.dataset.testid = 'superautorama-cup-add';
  const limits = el(
    doc,
    'span',
    'sa-cup-limits',
    t('superautorama.cupEditor.limits', { min: CUP_ROUNDS.min, max: CUP_ROUNDS.max }),
  );
  actions.append(addButton, limits);

  const summary = el(doc, 'div', 'sa-cup-summary sa-ed-status');
  summary.setAttribute('role', 'status');
  summary.dataset.testid = 'superautorama-cup-summary';

  const caption = el(doc, 'p', 'sa-ed-caption');
  caption.dataset.testid = 'superautorama-cup-caption';

  const board = createTrackBoard(doc, {
    t,
    locale: context.locale,
    saved,
    createRenderer,
    lanes: () => lanesOf(context.getValues()),
    difficulty: () => difficultyOf(context.getValues()),
    onTrack(points, flat) {
      const round = selected === null ? undefined : rounds[selected];
      if (selected === null || round?.kind !== 'drawn') return;
      replace(selected, { ...round, points, flat });
    },
    onName(name) {
      const round = selected === null ? undefined : rounds[selected];
      if (selected === null || round?.kind !== 'drawn') return;
      replace(selected, { ...round, name });
    },
  });

  const body = el(doc, 'div');
  body.dataset.testid = 'superautorama-cup-body';
  body.append(list, actions, summary, caption, board.root);
  root.append(notice, idle, body);
  element.append(style, root);

  // ---------------------------------------------------------------------------------------------------------
  // Checks: every drawn round against `validateTrack` for the form's lanes, cached per drawing.

  const checks = new Map<string, TrackIssue[]>();
  function issuesOf(round: EditorRound): TrackIssue[] {
    if (round.kind === 'preset') return [];
    const lanes = lanesOf(context.getValues());
    const key = JSON.stringify([round.points, round.flat, lanes]);
    let issues = checks.get(key);
    if (!issues) {
      issues = validateTrack({ points: round.points, flat: round.flat }, lanes);
      if (checks.size > 64) checks.clear();
      checks.set(key, issues);
    }
    return issues;
  }
  const nameMissing = (round: EditorRound) =>
    round.kind === 'drawn' && savedTrackName(round.name) === null;

  // ---------------------------------------------------------------------------------------------------------
  // Rendering.

  const trackName = (round: EditorRound) =>
    round.kind === 'preset' ? t(`superautorama.track.${round.preset}`) : round.name.trim();

  function option(value: string, text: string): HTMLOptionElement {
    const node = el(doc, 'option', '', text);
    node.value = value;
    return node;
  }

  function trackSelect(round: EditorRound, index: number): HTMLSelectElement {
    const select = el(doc, 'select');
    select.dataset.testid = `superautorama-cup-track-${String(index)}`;
    select.dataset.index = String(index);
    select.dataset.control = 'track';
    select.setAttribute('aria-label', t('superautorama.cupEditor.track', { number: index + 1 }));
    const builtIn = el(doc, 'optgroup');
    builtIn.label = t('superautorama.editor.startFromBuiltIn');
    builtIn.append(
      ...TRACK_PRESET_NAMES.map((name) =>
        option(`${PRESET_PREFIX}${name}`, t(`superautorama.track.${name}`)),
      ),
    );
    const savedTracks = saved.list();
    const savedGroup = el(doc, 'optgroup');
    savedGroup.label = t('superautorama.editor.startFromSaved');
    savedGroup.append(
      ...savedTracks.map((track) => option(`${SAVED_PREFIX}${track.name}`, track.name)),
    );
    select.append(
      ...(round.kind === 'drawn'
        ? [
            option(
              OWN,
              t('superautorama.cupEditor.own', {
                name: trackName(round) || t('superautorama.cupEditor.unnamed'),
              }),
            ),
          ]
        : []),
      builtIn,
      ...(savedTracks.length > 0 ? [savedGroup] : []),
      option(NEW, t('superautorama.cupEditor.drawNew')),
    );
    select.value = round.kind === 'drawn' ? OWN : `${PRESET_PREFIX}${round.preset}`;
    return select;
  }

  function rowButton(
    key: Parameters<Translate>[0],
    label: string,
    control: string,
    index: number,
    disabled: boolean,
  ): HTMLButtonElement {
    const node = el(doc, 'button', '', label);
    node.type = 'button';
    node.disabled = disabled;
    node.dataset.index = String(index);
    node.dataset.control = control;
    node.dataset.testid = `superautorama-cup-${control}-${String(index)}`;
    const text = t(key, { number: index + 1 });
    node.setAttribute('aria-label', text);
    node.title = text;
    return node;
  }

  function renderRows(focus?: { index: number; control: string }): void {
    list.replaceChildren(
      ...rounds.map((round, index) => {
        const row = el(doc, 'li', 'sa-cup-round');
        row.dataset.index = String(index);
        row.dataset.selected = String(index === selected);
        row.dataset.valid = String(issuesOf(round).length === 0 && !nameMissing(round));
        if (index === selected) row.setAttribute('aria-current', 'true');
        row.append(
          el(
            doc,
            'span',
            'sa-cup-number',
            t('superautorama.cupEditor.round', { number: index + 1 }),
          ),
          trackSelect(round, index),
          rowButton('superautorama.cupEditor.up', '↑', 'up', index, index === 0),
          rowButton(
            'superautorama.cupEditor.down',
            '↓',
            'down',
            index,
            index === rounds.length - 1,
          ),
          rowButton('superautorama.cupEditor.remove', '✕', 'remove', index, false),
        );
        return row;
      }),
    );
    if (focus) {
      const target = list.querySelector<HTMLElement>(
        `[data-index="${String(focus.index)}"][data-control="${focus.control}"]`,
      );
      if (target && !(target as HTMLButtonElement).disabled) target.focus();
    }
  }

  function renderSummary(): void {
    const problems: HTMLElement[] = [];
    if (rounds.length > 0 && rounds.length < CUP_ROUNDS.min) {
      problems.push(el(doc, 'p', '', t('superautorama.cupEditor.tooFew', { min: CUP_ROUNDS.min })));
    }
    rounds.forEach((round, index) => {
      const issues = issuesOf(round);
      const missing = nameMissing(round);
      if (issues.length === 0 && !missing) return;
      const section = el(doc, 'div');
      section.dataset.round = String(index);
      const items = el(doc, 'ul', 'sa-ed-issues');
      if (missing) {
        items.append(
          el(doc, 'li', '', t('superautorama.cupEditor.nameMissing', { number: index + 1 })),
        );
      }
      for (const issue of issues) {
        const { key, params } = issueMessage(issue);
        const item = el(doc, 'li', '', t(key, params));
        item.dataset.code = issue.code;
        items.append(item);
      }
      section.append(
        el(doc, 'h4', '', t('superautorama.cupEditor.round', { number: index + 1 })),
        items,
      );
      problems.push(section);
    });
    summary.hidden = rounds.length === 0;
    summary.dataset.valid = String(problems.length === 0);
    if (problems.length === 0) {
      summary.replaceChildren(
        el(doc, 'p', 'sa-ed-valid', t('superautorama.cupEditor.valid', { count: rounds.length })),
      );
    } else {
      summary.replaceChildren(el(doc, 'p', '', t('superautorama.cupEditor.invalid')), ...problems);
    }
  }

  function boardTrack(round: EditorRound): BoardTrack {
    return round.kind === 'preset'
      ? { kind: 'preset', preset: round.preset }
      : { kind: 'drawn', points: round.points, flat: round.flat, name: round.name };
  }

  /** The selected row and the board, without rebuilding the rows (a click in a row must reach its target). */
  function renderSelection(): void {
    for (const row of list.children) {
      if (!(row instanceof HTMLElement)) continue;
      const isSelected = row.dataset.index === String(selected);
      row.dataset.selected = String(isSelected);
      if (isSelected) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
    const round = selected === null ? undefined : rounds[selected];
    if (selected === null || !round) {
      caption.hidden = true;
      board.root.hidden = true;
      return;
    }
    caption.hidden = false;
    caption.textContent = t('superautorama.cupEditor.preview', {
      number: selected + 1,
      track: trackName(round) || t('superautorama.cupEditor.unnamed'),
    });
    board.root.hidden = false;
    board.show(boardTrack(round));
  }

  function render(focus?: { index: number; control: string }): void {
    const isCup = trackChoiceOf(context.getValues()) === 'cup';
    notice.hidden = rounds.length === 0 || isCup;
    idle.hidden = rounds.length > 0 || isCup;
    body.hidden = !isCup;
    addButton.disabled = rounds.length >= CUP_ROUNDS.max;
    renderRows(focus);
    renderSummary();
    renderSelection();
  }

  function emit(): void {
    context.onChange(toCupValue(rounds));
  }

  /** A change to one round from the board (points or name): the rows and checks follow, the board keeps its state. */
  function replace(index: number, round: EditorRound): void {
    rounds = rounds.map((current, i) => (i === index ? round : current));
    emit();
    notice.hidden = trackChoiceOf(context.getValues()) === 'cup';
    renderRows();
    renderSummary();
    caption.textContent = t('superautorama.cupEditor.preview', {
      number: index + 1,
      track: trackName(round) || t('superautorama.cupEditor.unnamed'),
    });
  }

  function change(
    next: EditorRound[],
    nextSelected: number | null,
    focus?: { index: number; control: string },
  ): void {
    rounds = next;
    selected =
      nextSelected === null || rounds.length === 0
        ? null
        : Math.min(Math.max(nextSelected, 0), rounds.length - 1);
    emit();
    render(focus);
  }

  // ---------------------------------------------------------------------------------------------------------
  // Input.

  const indexOf = (target: EventTarget | null): number | null => {
    const node = target instanceof Element ? target.closest('[data-index]') : null;
    if (!(node instanceof HTMLElement) || !list.contains(node)) return null;
    const index = Number(node.dataset.index);
    return Number.isInteger(index) && index < rounds.length ? index : null;
  };

  list.addEventListener(
    'click',
    (event) => {
      const index = indexOf(event.target);
      if (index === null) return;
      const control =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('[data-control]')?.dataset.control
          : undefined;
      const swap = (from: number, to: number) => {
        const next = [...rounds];
        const [moved] = next.splice(from, 1);
        if (!moved) return;
        next.splice(to, 0, moved);
        change(next, to, { index: to, control: control ?? 'up' });
      };
      if (control === 'up' && index > 0) swap(index, index - 1);
      else if (control === 'down' && index < rounds.length - 1) swap(index, index + 1);
      else if (control === 'remove') {
        const next = rounds.filter((_, i) => i !== index);
        const after = next.length === 0 ? null : Math.min(index, next.length - 1);
        change(next, after, after === null ? undefined : { index: after, control: 'remove' });
        if (after === null) addButton.focus();
      } else if (index !== selected) {
        selected = index;
        renderSelection();
      }
    },
    { signal },
  );

  list.addEventListener(
    'focusin',
    (event) => {
      const index = indexOf(event.target);
      if (index === null || index === selected) return;
      selected = index;
      renderSelection();
    },
    { signal },
  );

  list.addEventListener(
    'change',
    (event) => {
      const select = event.target;
      if (!(select instanceof HTMLSelectElement)) return;
      const index = indexOf(select);
      if (index === null) return;
      const value = select.value;
      let round: EditorRound | null = null;
      if (value.startsWith(PRESET_PREFIX)) {
        const preset = value.slice(PRESET_PREFIX.length);
        if ((TRACK_PRESET_NAMES as readonly string[]).includes(preset)) {
          round = { kind: 'preset', preset: preset as TrackPresetName };
        }
      } else if (value.startsWith(SAVED_PREFIX)) {
        const track = saved.find(value.slice(SAVED_PREFIX.length));
        if (track) {
          round = {
            kind: 'drawn',
            name: track.name,
            points: [...track.points],
            flat: [...track.flat],
          };
        }
      } else if (value === NEW) {
        round = {
          kind: 'drawn',
          name: t('superautorama.cupEditor.defaultName', { number: index + 1 }),
          points: [],
          flat: [],
        };
      }
      if (!round) return;
      change(
        rounds.map((current, i) => (i === index ? round : current)),
        index,
        { index, control: 'track' },
      );
    },
    { signal },
  );

  addButton.addEventListener(
    'click',
    () => {
      if (rounds.length >= CUP_ROUNDS.max) return;
      const last = rounds.at(-1);
      const copy: EditorRound = last ?? { kind: 'preset', preset: TRACK_PRESET_NAMES[0] };
      change([...rounds, copy], rounds.length);
    },
    { signal },
  );

  clearButton.addEventListener(
    'click',
    () => {
      change([], null);
    },
    { signal },
  );

  // Track says whether the rounds are used; lanes change every check and the preview.
  const unsubscribe = context.subscribe(() => {
    render();
    board.refresh();
  });
  // A track saved or deleted: the lists of every row follow.
  const unsubscribeSaved = saved.subscribe(() => {
    renderRows();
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
