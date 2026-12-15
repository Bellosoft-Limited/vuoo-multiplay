// The `track` field editor of the room-creation form (GDD §6, "Track editor"; SDK configuration field editors,
// ADR-0017). It always previews what the form's Track field selects: a preset read-only, the drawing board for
// Custom, and a pointer to the Cup field for a cup. Every change of the drawing is checked with `validateTrack` and
// the issues are listed in the form's language and marked on the preview. It only fills the field: it runs in the
// creator's browser, and the server validates the configuration again.
import type { ConfigEditorContext } from '@vuoo/experience-sdk/client';

import { TRACK_PRESET_NAMES, type TrackPresetName } from '../contracts.js';
import { createCanvas2dRenderer } from './canvas2d-renderer.js';
import { el, type Translate } from './dom.js';
import type { Renderer } from './renderer.js';
import { createSavedTrackStore } from './saved-tracks.js';
import { BOARD_CSS, createTrackBoard } from './track-board.js';
import {
  difficultyOf,
  lanesOf,
  parseFlat,
  parseTrackValue,
  toTrackValue,
  trackChoiceOf,
  type EditorPoint,
} from './track-editor-model.js';

/** Mounts the editor in `element`; returns the unmount function that removes everything it created. */
export function mountTrackEditor(
  element: HTMLElement,
  context: ConfigEditorContext,
  createRenderer: (doc: Document) => Renderer = createCanvas2dRenderer,
): () => void {
  const doc = element.ownerDocument;
  const t: Translate = (key, params) => context.t(key, params);
  const listening = new AbortController();
  const { signal } = listening;

  let points: EditorPoint[] = parseTrackValue(context.value);
  /** Indexes of the drawing's flat crossings. */
  let flat: number[] = parseFlat(context.value);
  /** The name to save the drawing under; kept while the editor is open. */
  let name = '';

  const style = el(doc, 'style');
  style.textContent = BOARD_CSS;
  const root = el(doc, 'div', 'sa-editor');
  root.dataset.testid = 'superautorama-track-editor';

  // A drawing in the field while Track is not Custom: the room would be refused with it.
  const notice = el(doc, 'p', 'sa-ed-notice');
  notice.dataset.testid = 'superautorama-editor-notice';
  const noticeText = el(doc, 'span', '', t('superautorama.editor.notCustom'));
  const discardButton = el(doc, 'button', '', t('superautorama.editor.discard'));
  discardButton.type = 'button';
  discardButton.dataset.testid = 'superautorama-editor-discard';
  notice.append(noticeText, discardButton);

  const caption = el(doc, 'p', 'sa-ed-caption');
  caption.dataset.testid = 'superautorama-editor-caption';

  const board = createTrackBoard(doc, {
    t,
    locale: context.locale,
    saved: createSavedTrackStore(doc.defaultView, context.locale),
    createRenderer,
    lanes: () => lanesOf(context.getValues()),
    difficulty: () => difficultyOf(context.getValues()),
    onTrack(next, nextFlat) {
      points = next;
      flat = nextFlat;
      context.onChange(toTrackValue(points, flat));
      sync();
    },
    onName(next) {
      name = next;
    },
  });

  root.append(notice, caption, board.root);
  element.append(style, root);

  /** Shows what Track selects now. */
  function sync(): void {
    const choice = trackChoiceOf(context.getValues());
    const custom = choice === 'custom';
    notice.hidden = custom || points.length === 0;
    if ((TRACK_PRESET_NAMES as readonly string[]).includes(choice)) {
      const preset = choice as TrackPresetName;
      caption.textContent = t('superautorama.editor.previewPreset', {
        track: t(`superautorama.track.${preset}`),
      });
      caption.hidden = false;
      board.root.hidden = false;
      board.show({ kind: 'preset', preset });
    } else if (custom) {
      caption.hidden = true;
      board.root.hidden = false;
      board.show({ kind: 'drawn', points, flat, name });
    } else {
      caption.textContent = t('superautorama.editor.cupSelected');
      caption.hidden = false;
      board.root.hidden = true;
    }
  }

  discardButton.addEventListener(
    'click',
    () => {
      points = [];
      flat = [];
      context.onChange(undefined);
      sync();
    },
    { signal },
  );

  // Track picks what is shown; lanes change the width of the track.
  const unsubscribe = context.subscribe(() => {
    sync();
    board.refresh();
  });

  sync();

  return () => {
    unsubscribe();
    listening.abort();
    board.destroy();
    style.remove();
    root.remove();
  };
}
