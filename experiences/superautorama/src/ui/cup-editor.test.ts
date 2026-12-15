// @vitest-environment happy-dom
import type { ConfigEditorContext, ConfigEditorValues } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { afterEach, describe, expect, it } from 'vitest';

import { catalogs } from '../catalogs.js';
import { TRACK_PRESETS } from '../rules/tracks/index.js';
import { mountCupEditor } from './cup-editor.js';
import { editors } from './editors.js';
import type { Renderer } from './renderer.js';
import { createSavedTrackStore } from './saved-tracks.js';
import type { Scene } from './scene.js';

function harness(options: { value?: unknown; values?: ConfigEditorValues; locale?: Locale } = {}) {
  const locale = options.locale ?? 'en-GB';
  let values: ConfigEditorValues = options.values ?? { trackPreset: 'cup', lanes: 5 };
  const listeners = new Set<() => void>();
  const changes: unknown[] = [];
  const context: ConfigEditorContext = {
    locale,
    t: createTestTranslator(locale, catalogs),
    field: 'cup',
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
  const renderer: Renderer = {
    mount: () => undefined,
    draw: (scene) => scenes.push(scene),
    resize: () => undefined,
    destroy: () => undefined,
  };
  return { renderer, scenes };
}

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const rows = () => [...document.querySelectorAll<HTMLElement>('.sa-cup-round')];
const handles = () => [...document.querySelectorAll<HTMLButtonElement>('.sa-ed-handle')];
const trackOf = (index: number) =>
  q(`superautorama-cup-track-${String(index)}`) as HTMLSelectElement | null;
function choose(index: number, value: string) {
  const select = trackOf(index);
  if (!select) throw new Error(`no select ${String(index)}`);
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

const ELLIPSE = Array.from({ length: 16 }, (_, i): [number, number] => {
  const angle = (i / 16) * 2 * Math.PI;
  return [Math.round(800 + 600 * Math.cos(angle)), Math.round(450 + 300 * Math.sin(angle))];
});

describe('cup editor', () => {
  let unmount: (() => void) | null = null;
  afterEach(() => {
    unmount?.();
    unmount = null;
    document.body.replaceChildren();
    window.localStorage.clear();
  });

  function mount(h: ReturnType<typeof harness>, renderer = fakeRenderer().renderer) {
    const element = document.createElement('div');
    document.body.append(element);
    unmount = mountCupEditor(element, h.context, () => renderer);
    return element;
  }

  it('is the `cup` editor of the editors entrypoint', () => {
    expect(typeof editors.cup).toBe('function');
  });

  it('starts empty, adds rounds as copies of the last one and caps them at 8', () => {
    const h = harness();
    mount(h);
    expect(rows()).toHaveLength(0);
    expect(q('superautorama-cup-summary')?.hidden).toBe(true);
    q('superautorama-cup-add')?.click();
    expect(h.changes.at(-1)).toEqual({ rounds: [{ preset: 'classic' }] });
    expect(q('superautorama-cup-summary')?.textContent).toContain('Add at least 2 rounds.');
    choose(0, 'preset:rectangle');
    q('superautorama-cup-add')?.click();
    expect(h.changes.at(-1)).toEqual({
      rounds: [{ preset: 'rectangle' }, { preset: 'rectangle' }],
    });
    expect(q('superautorama-cup-summary')?.textContent).toBe('The cup is ready: 2 rounds.');
    for (let i = 0; i < 10; i += 1) q('superautorama-cup-add')?.click();
    expect(rows()).toHaveLength(8);
    expect((q('superautorama-cup-add') as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows the selected round: a preset read-only, a drawn track on the drawing board', async () => {
    const h = harness({
      value: { rounds: [{ preset: 'rectangle' }, { name: 'Ellipse', points: ELLIPSE }] },
    });
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    expect(rows().map((row) => row.dataset.selected)).toEqual(['true', 'false']);
    expect(q('superautorama-cup-caption')?.textContent).toBe('Round 1: Rectangle');
    expect(handles()).toHaveLength(0);
    rows()[1]
      ?.querySelector('.sa-cup-number')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(rows().map((row) => row.dataset.selected)).toEqual(['false', 'true']);
    expect(q('superautorama-cup-caption')?.textContent).toBe('Round 2: Ellipse');
    expect(handles()).toHaveLength(16);
    expect(trackOf(1)?.selectedOptions[0]?.textContent).toBe('Ellipse (this round)');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(fake.scenes.length).toBeGreaterThan(0);

    // Renaming the round goes into the field and the row.
    const name = q('superautorama-editor-name') as HTMLInputElement;
    name.value = 'Big loop';
    name.dispatchEvent(new Event('input'));
    expect(h.changes.at(-1)).toEqual({
      rounds: [{ preset: 'rectangle' }, { name: 'Big loop', points: ELLIPSE }],
    });
    expect(trackOf(1)?.selectedOptions[0]?.textContent).toBe('Big loop (this round)');
  });

  it('copies a saved track into its round and starts a new drawing on request', () => {
    createSavedTrackStore(window, 'en-GB').save('Ellipse', ELLIPSE);
    const h = harness({ value: { rounds: [{ preset: 'rectangle' }, { preset: 'classic' }] } });
    mount(h);
    choose(1, 'saved:Ellipse');
    expect(h.changes.at(-1)).toEqual({
      rounds: [{ preset: 'rectangle' }, { name: 'Ellipse', points: ELLIPSE }],
    });
    // The round keeps its copy when the saved track goes away.
    createSavedTrackStore(window, 'en-GB').remove('Ellipse');
    expect(trackOf(1)?.selectedOptions[0]?.textContent).toBe('Ellipse (this round)');

    choose(0, 'new');
    expect(h.changes.at(-1)).toEqual({
      rounds: [
        { name: 'Track 1', points: [] },
        { name: 'Ellipse', points: ELLIPSE },
      ],
    });
    expect(q('superautorama-cup-caption')?.textContent).toBe('Round 1: Track 1');
  });

  it('keeps the flat crossings of a drawn round: from the field, a saved track and the crossing button', async () => {
    const eight = TRACK_PRESETS.figure8.points.map(([x, y]): [number, number] => [x, y]);
    createSavedTrackStore(window, 'en-GB').save('Crash eight', eight, [0]);
    const h = harness({
      value: { rounds: [{ preset: 'rectangle' }, { name: 'Eight', points: eight, flat: [0] }] },
    });
    mount(h);
    choose(0, 'saved:Crash eight');
    expect(h.changes.at(-1)).toEqual({
      rounds: [
        { name: 'Crash eight', points: eight, flat: [0] },
        { name: 'Eight', points: eight, flat: [0] },
      ],
    });
    // Round 2 is shown with its crossing flat; its button sets it back to a bridge.
    rows()[1]
      ?.querySelector('.sa-cup-number')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const mark = q('superautorama-editor-crossing');
    expect(mark?.getAttribute('aria-pressed')).toBe('true');
    mark?.click();
    expect(h.changes.at(-1)).toEqual({
      rounds: [
        { name: 'Crash eight', points: eight, flat: [0] },
        { name: 'Eight', points: eight },
      ],
    });
  });

  it('moves and removes rounds', () => {
    const h = harness({
      value: { rounds: [{ preset: 'rectangle' }, { preset: 'classic' }, { preset: 'hairpins' }] },
    });
    mount(h);
    q('superautorama-cup-down-0')?.click();
    expect(h.changes.at(-1)).toEqual({
      rounds: [{ preset: 'classic' }, { preset: 'rectangle' }, { preset: 'hairpins' }],
    });
    expect(rows()[1]?.dataset.selected).toBe('true');
    q('superautorama-cup-up-2')?.click();
    expect(h.changes.at(-1)).toEqual({
      rounds: [{ preset: 'classic' }, { preset: 'hairpins' }, { preset: 'rectangle' }],
    });
    q('superautorama-cup-remove-0')?.click();
    expect(h.changes.at(-1)).toEqual({ rounds: [{ preset: 'hairpins' }, { preset: 'rectangle' }] });
    q('superautorama-cup-remove-0')?.click();
    q('superautorama-cup-remove-0')?.click();
    expect(h.changes.at(-1)).toBeUndefined();
    expect(q('superautorama-cup-caption')?.hidden).toBe(true);
  });

  it('lists the problems of each round in the form language', () => {
    const tight = [
      [700, 400],
      [800, 400],
      [800, 500],
      [700, 500],
    ];
    const h = harness({
      value: {
        rounds: [
          { preset: 'rectangle' },
          { name: '', points: ELLIPSE },
          { name: 'Tiny', points: tight },
        ],
      },
      locale: 'pt-BR',
    });
    mount(h);
    const summary = q('superautorama-cup-summary');
    expect(summary?.dataset.valid).toBe('false');
    const pt = catalogs['pt-BR'];
    expect(summary?.textContent).toContain(
      pt['superautorama.cupEditor.nameMissing'].replace('{number}', '2'),
    );
    expect(summary?.querySelector('[data-round="2"] h4')?.textContent).toBe(
      pt['superautorama.cupEditor.round'].replace('{number}', '3'),
    );
    expect(summary?.querySelectorAll('[data-round="2"] li').length).toBeGreaterThan(0);
    expect(rows().map((row) => row.dataset.valid)).toEqual(['true', 'false', 'false']);
  });

  it('shows only a hint while Track is not Cup, and the rounds once it is', () => {
    const h = harness({ values: { trackPreset: 'classic', lanes: 5 } });
    mount(h);
    expect(q('superautorama-cup-idle')?.hidden).toBe(false);
    expect(q('superautorama-cup-body')?.hidden).toBe(true);
    expect(q('superautorama-cup-notice')?.hidden).toBe(true);
    h.setValues({ trackPreset: 'cup', lanes: 5 });
    expect(q('superautorama-cup-idle')?.hidden).toBe(true);
    expect(q('superautorama-cup-body')?.hidden).toBe(false);
  });

  it('says when the rounds are not used and clears them', () => {
    const h = harness({
      value: { rounds: [{ preset: 'rectangle' }, { preset: 'classic' }] },
      values: { trackPreset: 'rectangle', lanes: 5 },
    });
    mount(h);
    expect(q('superautorama-cup-notice')?.hidden).toBe(false);
    // Rounds left in the field: the notice with Clear stands in for the hint.
    expect(q('superautorama-cup-idle')?.hidden).toBe(true);
    h.setValues({ trackPreset: 'cup', lanes: 5 });
    expect(q('superautorama-cup-notice')?.hidden).toBe(true);
    h.setValues({ trackPreset: 'rectangle', lanes: 5 });
    q('superautorama-cup-clear')?.click();
    expect(h.changes.at(-1)).toBeUndefined();
    expect(rows()).toHaveLength(0);
  });

  it('removes everything it created on unmount', () => {
    const h = harness({ value: { rounds: [{ preset: 'rectangle' }, { preset: 'classic' }] } });
    const element = mount(h);
    expect(h.listeners.size).toBe(1);
    unmount?.();
    unmount = null;
    expect(element.childNodes).toHaveLength(0);
    expect(h.listeners.size).toBe(0);
  });
});
