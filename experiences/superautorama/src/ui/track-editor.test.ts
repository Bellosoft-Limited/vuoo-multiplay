// @vitest-environment happy-dom
import type { ConfigEditorContext, ConfigEditorValues } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../catalogs.js';
import { validateTrack } from '../rules/track.js';
import { TRACK_PRESETS } from '../rules/tracks/index.js';
import { editors } from './editors.js';
import type { Renderer } from './renderer.js';
import type { Scene } from './scene.js';
import { mountTrackEditor } from './track-editor.js';

function harness(options: { value?: unknown; values?: ConfigEditorValues; locale?: Locale } = {}) {
  const locale = options.locale ?? 'en-GB';
  let values: ConfigEditorValues = options.values ?? { trackPreset: 'custom', lanes: 3 };
  const listeners = new Set<() => void>();
  const changes: unknown[] = [];
  const context: ConfigEditorContext = {
    locale,
    t: createTestTranslator(locale, catalogs),
    field: 'track',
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

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const handles = () => [...document.querySelectorAll<HTMLButtonElement>('.sa-ed-handle')];
const issueCodes = () =>
  [...document.querySelectorAll<HTMLElement>('.sa-ed-issues li')].map((li) => li.dataset.code);

/** Gives the stage a 16:9 box of 800 × 450 px at the origin, so 1 px on screen is 2 virtual px. */
function sizeStage(): HTMLElement {
  const stage = q('superautorama-editor-stage');
  if (!stage) throw new Error('no stage');
  stage.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 800, height: 450, right: 800, bottom: 450, x: 0, y: 0 }) as DOMRect;
  return stage;
}

function pointer(target: Element, type: string, x: number, y: number) {
  target.dispatchEvent(
    new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, button: 0 }),
  );
}

const ELLIPSE = {
  points: Array.from({ length: 16 }, (_, i): [number, number] => {
    const angle = (i / 16) * 2 * Math.PI;
    return [Math.round(800 + 600 * Math.cos(angle)), Math.round(450 + 300 * Math.sin(angle))];
  }),
};

describe('track editor', () => {
  let unmount: (() => void) | null = null;
  afterEach(() => {
    unmount?.();
    unmount = null;
    document.body.replaceChildren();
  });

  function mount(h: ReturnType<typeof harness>, renderer = fakeRenderer().renderer) {
    const element = document.createElement('div');
    document.body.append(element);
    unmount = mountTrackEditor(element, h.context, () => renderer);
    return element;
  }

  it('is the `track` editor of the editors entrypoint', () => {
    expect(typeof editors.track).toBe('function');
  });

  it('starts from the field value and draws the real track with its scenery', async () => {
    const h = harness({ value: ELLIPSE });
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    expect(handles()).toHaveLength(16);
    expect(handles()[0]?.dataset.start).toBe('true');
    expect(handles()[0]?.getAttribute('aria-label')).toBe(
      'Point 1, start/finish line: x 1,400, y 450',
    );
    expect(handles()[0]?.textContent).toBe('1');
    await frame();
    const layers = fake.scenes.at(-1)?.layers.map((layer) => layer.name);
    expect(layers).toEqual(['grass', 'track', 'bridges', 'scenery', 'overlays']);
    expect(q('superautorama-editor-status')?.dataset.valid).toBe('true');
    expect(q('superautorama-editor-status')?.textContent).toMatch(
      /^Valid track: a lap is about [\d,]+ px\.$/,
    );
    expect(q('superautorama-editor-notice')?.hidden).toBe(true);
    expect(h.changes).toEqual([]);
  });

  it('ignores a field value that is not a track', async () => {
    const h = harness({ value: { points: [[1, 'x']] } });
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    expect(handles()).toHaveLength(0);
    await frame();
    // Grass and marks only, and the reason in the form's language.
    expect(fake.scenes.at(-1)?.layers.map((layer) => layer.name)).toEqual(['grass', 'overlays']);
    expect(issueCodes()).toEqual(['POINT_COUNT']);
    expect(q('superautorama-editor-status')?.textContent).toContain(
      'Add at least 4 points: the track has none yet.',
    );
  });

  it('adds points by clicking empty ground and emits integer points', async () => {
    const h = harness();
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    const stage = sizeStage();
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 100.3, clientY: 50 }));
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 700, clientY: 50 }));
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 700, clientY: 400 }));
    expect(h.changes.at(-1)).toEqual({
      points: [
        [201, 100],
        [1400, 100],
        [1400, 800],
      ],
    });
    expect(handles()).toHaveLength(3);
    await frame();
    // Fewer than four points: the control polygon and the issue, without crashing.
    expect(fake.scenes.at(-1)?.layers.map((layer) => layer.name)).toEqual(['grass', 'overlays']);
    expect(fake.scenes.at(-1)?.layers.at(-1)?.shapes.length).toBeGreaterThan(0);
    expect(issueCodes()).toEqual(['POINT_COUNT']);
    expect(document.querySelector('.sa-ed-count')?.textContent).toBe('3 points');
  });

  it('adds every new point after the last one, in click order, even beside a side of the loop', () => {
    const h = harness({
      value: {
        points: [
          [400, 200],
          [1200, 200],
          [1200, 700],
          [400, 700],
        ],
      },
    });
    mount(h);
    const stage = sizeStage();
    // Right beside the side from point 2 to point 3 (1200, 200 → 1200, 700): still becomes point 5.
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 625, clientY: 225 }));
    expect(h.changes.at(-1)).toEqual({
      points: [
        [400, 200],
        [1200, 200],
        [1200, 700],
        [400, 700],
        [1250, 450],
      ],
    });
    expect(handles().at(-1)?.textContent).toBe('5');
  });

  it('suggests a change that makes an invalid track valid, and applies it', async () => {
    const points = TRACK_PRESETS.classic.points.map(([x, y], i) =>
      i === 3 ? [x + 140, y + 90] : [x, y],
    );
    const h = harness({ value: { points }, values: { trackPreset: 'custom', lanes: 5 } });
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    await frame();
    expect(issueCodes()).toEqual(['TOO_TIGHT']);
    expect(q('superautorama-editor-suggestion')?.textContent).toContain('Looking for changes');
    await vi.waitFor(
      () => {
        expect(q('superautorama-editor-suggestion')?.dataset.state).toBe('found');
      },
      { timeout: 5000, interval: 20 },
    );
    expect(q('superautorama-editor-suggestion')?.textContent).toMatch(
      /^Suggestion: move point \d+ to the green mark\. That makes the track valid\./,
    );
    // The green mark is drawn over the preview.
    await frame();
    const overlay = JSON.stringify(fake.scenes.at(-1)?.layers.at(-1)?.shapes);
    expect(overlay).toContain('rgb(46,204,113)');

    q('superautorama-editor-apply')?.click();
    const applied = h.changes.at(-1) as { points: [number, number][] };
    expect(validateTrack(applied, 5)).toEqual([]);
    await frame();
    expect(q('superautorama-editor-status')?.dataset.valid).toBe('true');
    expect(q('superautorama-editor-suggestion')).toBeNull();
  });

  it('suggests several changes at once when one is not enough, and applies them all', async () => {
    // Clicked into the corners of the space: every corner is out of bounds.
    const corners = [
      [60, 40],
      [1540, 40],
      [1540, 860],
      [60, 860],
    ];
    const h = harness({ value: { points: corners }, values: { trackPreset: 'custom', lanes: 5 } });
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    await frame();
    expect(issueCodes()).toEqual(['OUT_OF_BOUNDS']);
    await vi.waitFor(
      () => {
        expect(q('superautorama-editor-suggestion')?.dataset.state).toBe('found');
      },
      { timeout: 5000, interval: 20 },
    );
    // One sentence per message: how many changes, what they are, and what they do together.
    const sentences = [
      ...(q('superautorama-editor-suggestion')?.querySelectorAll('p > span') ?? []),
    ].map((node) => node.textContent);
    expect(sentences).toEqual([
      expect.stringMatching(/^Suggestion: \d+ changes, shown in green\.$/),
      expect.stringMatching(/^Move \d+ points to their green marks\.$/),
      'Together they make the track valid; the dashed green line shows it.',
    ]);
    // The suggested track is drawn as a closed dashed green line under the marks.
    await frame();
    const shapes = fake.scenes.at(-1)?.layers.at(-1)?.shapes ?? [];
    expect(
      shapes.some(
        (shape) =>
          shape.kind === 'polyline' && shape.closed && shape.stroke?.color === 'rgb(46,204,113)',
      ),
    ).toBe(true);

    q('superautorama-editor-apply')?.click();
    const applied = h.changes.at(-1) as { points: [number, number][] };
    expect(applied.points).toHaveLength(4);
    expect(validateTrack(applied, 5)).toEqual([]);
    await frame();
    expect(q('superautorama-editor-status')?.dataset.valid).toBe('true');
  });

  it('drags a point and emits once, when the drag ends', () => {
    const h = harness({ value: ELLIPSE });
    mount(h);
    sizeStage();
    const handle = handles()[4];
    if (!handle) throw new Error('no handle');
    pointer(handle, 'pointerdown', 400, 225);
    pointer(handle, 'pointermove', 410, 230);
    pointer(handle, 'pointermove', 420, 240);
    expect(h.changes).toEqual([]);
    expect(handle.dataset.selected).toBe('true');
    pointer(handle, 'pointerup', 420, 240);
    expect(h.changes).toHaveLength(1);
    expect((h.changes[0] as { points: number[][] }).points[4]).toEqual([840, 480]);
    // Clicking a handle never adds a point.
    handle.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 420, clientY: 240 }));
    expect(handles()).toHaveLength(16);
  });

  it('moves the selected point with the arrow keys and deletes it', () => {
    const h = harness({ value: ELLIPSE });
    mount(h);
    const handle = handles()[2];
    if (!handle) throw new Error('no handle');
    handle.focus();
    handle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
    handle.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown', shiftKey: true }),
    );
    const moved = h.changes.at(-1) as { points: number[][] };
    const [x, y] = ELLIPSE.points[2] ?? [0, 0];
    expect(moved.points[2]).toEqual([x - 1, y + 10]);
    expect((q('superautorama-editor-delete') as HTMLButtonElement | null)?.disabled).toBe(false);
    handle.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Delete' }));
    expect((h.changes.at(-1) as { points: number[][] }).points).toHaveLength(15);
    expect(handles()).toHaveLength(15);
    // The previous point is selected, so deleting can go on.
    expect(handles()[1]?.dataset.selected).toBe('true');
    q('superautorama-editor-delete')?.click();
    expect(handles()).toHaveLength(14);
  });

  it('starts from a preset, reverses it and clears it', () => {
    const h = harness();
    mount(h);
    const select = q('superautorama-editor-preset') as HTMLSelectElement | null;
    if (!select) throw new Error('no select');
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'Choose a track…',
      'Classic',
      'Rectangle',
      'Figure eight',
      'Figure eight, flat crossing',
      'Hairpins',
      'Grand Prix',
      'Grand Prix, flat crossing',
    ]);
    select.value = 'rectangle';
    select.dispatchEvent(new Event('change'));
    expect(h.changes.at(-1)).toEqual({ points: TRACK_PRESETS.rectangle.points });
    expect(select.value).toBe('');
    q('superautorama-editor-reverse')?.click();
    const reversed = (h.changes.at(-1) as { points: number[][] }).points;
    expect(reversed[0]).toEqual(TRACK_PRESETS.rectangle.points[0]);
    expect(reversed[1]).toEqual(TRACK_PRESETS.rectangle.points.at(-1));
    q('superautorama-editor-clear')?.click();
    expect(h.changes.at(-1)).toBeUndefined();
    expect(h.changes).toHaveLength(3);
    expect(handles()).toHaveLength(0);
  });

  it('switches a crossing between a bridge and a flat crossing with its button, and keeps it through edits', async () => {
    const h = harness();
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    const select = q('superautorama-editor-preset') as HTMLSelectElement | null;
    if (!select) throw new Error('no select');
    const marks = () => [
      ...document.querySelectorAll<HTMLButtonElement>(
        '[data-testid="superautorama-editor-crossing"]',
      ),
    ];
    const help = q('superautorama-editor-crossing-help');
    await frame();
    expect(marks()).toHaveLength(0);
    expect(help?.hidden).toBe(true);

    select.value = 'figure8';
    select.dispatchEvent(new Event('change'));
    expect(h.changes.at(-1)).toEqual({ points: TRACK_PRESETS.figure8.points });
    await frame();
    expect(marks()).toHaveLength(1);
    expect(help?.hidden).toBe(false);
    const [mark] = marks();
    expect(mark?.getAttribute('aria-pressed')).toBe('false');
    expect(mark?.getAttribute('aria-label')).toBe('Crossing 1: bridge');
    // The button sits beside the crossing in the middle of the figure eight, clear of the point on it.
    const left = parseFloat(mark?.style.left ?? '');
    const top = parseFloat(mark?.style.top ?? '');
    expect(Math.hypot(left - 50, top - 50)).toBeGreaterThan(3);
    expect(Math.hypot(left - 50, top - 50)).toBeLessThan(15);

    mark?.click();
    expect(h.changes.at(-1)).toEqual({ points: TRACK_PRESETS.figure8.points, flat: [0] });
    // A click on the button adds no point.
    expect(handles()).toHaveLength(TRACK_PRESETS.figure8.points.length);
    await frame();
    expect(marks()[0]?.getAttribute('aria-pressed')).toBe('true');
    expect(marks()[0]?.getAttribute('aria-label')).toBe('Crossing 1: flat, cars crash');
    expect(fake.scenes.at(-1)?.layers.find((layer) => layer.name === 'bridges')?.shapes).toEqual(
      [],
    );

    // Moving a point a little keeps the crossing flat; Undo brings the bridge back.
    const first = handles()[1];
    first?.focus();
    first?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect((h.changes.at(-1) as { flat?: number[] }).flat).toEqual([0]);
    q('superautorama-editor-undo')?.click();
    q('superautorama-editor-undo')?.click();
    expect(h.changes.at(-1)).toEqual({ points: TRACK_PRESETS.figure8.points });

    // A preset with a flat crossing starts with it.
    select.value = 'figure8Flat';
    select.dispatchEvent(new Event('change'));
    expect(h.changes.at(-1)).toEqual({ points: TRACK_PRESETS.figure8.points, flat: [0] });
    const value = h.changes.at(-1);
    expect(validateTrack(value as { points: [number, number][]; flat: number[] }, 3)).toEqual([]);
  });

  it('undoes and redoes edits with the buttons, and a new edit forgets the redo', () => {
    const h = harness();
    mount(h);
    const stage = sizeStage();
    const undo = q('superautorama-editor-undo') as HTMLButtonElement | null;
    const redo = q('superautorama-editor-redo') as HTMLButtonElement | null;
    if (!undo || !redo) throw new Error('no undo or redo');
    expect(undo.disabled).toBe(true);
    expect(redo.disabled).toBe(true);
    const click = (x: number, y: number) => {
      stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
    };
    click(100, 100);
    click(700, 100);
    click(400, 400);
    expect(handles()).toHaveLength(3);
    expect(undo.disabled).toBe(false);
    undo.click();
    undo.click();
    expect(handles()).toHaveLength(1);
    expect(h.changes.at(-1)).toEqual({ points: [[200, 200]] });
    expect(redo.disabled).toBe(false);
    redo.click();
    expect(h.changes.at(-1)).toEqual({
      points: [
        [200, 200],
        [1400, 200],
      ],
    });
    undo.click();
    undo.click();
    expect(h.changes.at(-1)).toBeUndefined();
    expect(undo.disabled).toBe(true);
    redo.click();
    click(600, 300);
    expect(redo.disabled).toBe(true);
    expect(h.changes.at(-1)).toEqual({
      points: [
        [200, 200],
        [1200, 600],
      ],
    });
  });

  it('undoes with Ctrl+Z and redoes with Ctrl+Y or Ctrl+Shift+Z; a drag is one step', () => {
    const h = harness({ value: ELLIPSE });
    mount(h);
    sizeStage();
    const board = q('superautorama-editor-stage')?.parentElement;
    const handle = handles()[4];
    if (!board || !handle) throw new Error('no board');
    const key = (init: KeyboardEventInit, target: Element = board) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      return event;
    };
    pointer(handle, 'pointerdown', 400, 225);
    pointer(handle, 'pointermove', 410, 230);
    pointer(handle, 'pointermove', 420, 240);
    pointer(handle, 'pointerup', 420, 240);
    expect(key({ key: 'z', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(h.changes.at(-1)).toEqual(ELLIPSE);
    key({ key: 'y', ctrlKey: true });
    expect((h.changes.at(-1) as { points: number[][] }).points[4]).toEqual([840, 480]);
    key({ key: 'z', metaKey: true });
    expect(h.changes.at(-1)).toEqual(ELLIPSE);
    key({ key: 'Z', ctrlKey: true, shiftKey: true }, handle);
    expect((h.changes.at(-1) as { points: number[][] }).points[4]).toEqual([840, 480]);
    // The name field keeps the browser's own undo.
    const name = q('superautorama-editor-name');
    if (!name) throw new Error('no name');
    const changes = h.changes.length;
    expect(key({ key: 'z', ctrlKey: true }, name).defaultPrevented).toBe(false);
    expect(h.changes).toHaveLength(changes);
  });

  it('says when the drawn track is not used and follows the other fields', async () => {
    const h = harness({ value: ELLIPSE, values: { trackPreset: 'rectangle', lanes: 5 } });
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    const notice = q('superautorama-editor-notice');
    expect(notice?.hidden).toBe(false);
    expect(notice?.textContent).toContain('“Custom”');
    await frame();
    const drawn = fake.scenes.length;
    const widthAt5 = fake.scenes.at(-1)?.layers[1]?.shapes;
    h.setValues({ trackPreset: 'custom', lanes: 1 });
    expect(notice?.hidden).toBe(true);
    await frame();
    expect(fake.scenes.length).toBeGreaterThan(drawn);
    // One lane: a narrower road, built again.
    expect(fake.scenes.at(-1)?.layers[1]?.shapes).not.toBe(widthAt5);
  });

  it('lists the issues in the form language and marks where they are', async () => {
    // A circle too close to the top edge for five lanes.
    const close = {
      points: Array.from({ length: 16 }, (_, i) => {
        const angle = (i / 16) * 2 * Math.PI;
        return [Math.round(800 + 300 * Math.cos(angle)), Math.round(350 + 300 * Math.sin(angle))];
      }),
    };
    const h = harness({
      value: close,
      values: { trackPreset: 'custom', lanes: 5 },
      locale: 'pt-BR',
    });
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    await frame();
    expect(issueCodes()).toEqual(['OUT_OF_BOUNDS']);
    // The pt-BR message, up to its first parameter.
    const message = catalogs['pt-BR']['superautorama.editor.issue.outOfBounds'].split('{')[0] ?? '';
    expect(message).not.toBe('');
    expect(q('superautorama-editor-status')?.textContent).toContain(message);
    const marks = fake.scenes
      .at(-1)
      ?.layers.at(-1)
      ?.shapes.filter((shape) => shape.kind === 'circle');
    expect(marks?.length).toBe(2);
  });

  it('previews the preset Track selects, read-only, and follows Track', async () => {
    const h = harness({ values: { trackPreset: 'figure8', lanes: 5 } });
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    expect(handles()).toHaveLength(0);
    expect(q('superautorama-editor-caption')?.textContent).toContain('Figure eight');
    expect(q('superautorama-editor-preset')?.closest('[hidden]')).not.toBeNull();
    expect(q('superautorama-editor-notice')?.hidden).toBe(true);
    await frame();
    // The real track with its bridge, and the direction arrows over it.
    expect(fake.scenes.at(-1)?.layers.map((layer) => layer.name)).toEqual([
      'grass',
      'track',
      'bridges',
      'scenery',
      'overlays',
    ]);
    // Clicking the preview adds nothing.
    sizeStage();
    q('superautorama-editor-stage')?.dispatchEvent(
      new MouseEvent('click', { bubbles: true, clientX: 100, clientY: 100 }),
    );
    expect(h.changes).toEqual([]);

    h.setValues({ trackPreset: 'custom', lanes: 5 });
    expect(q('superautorama-editor-caption')?.hidden).toBe(true);
    expect(q('superautorama-editor-preset')?.closest('[hidden]')).toBeNull();
    h.setValues({ trackPreset: 'cup', lanes: 5 });
    expect(q('superautorama-editor-caption')?.textContent).toContain('Cup field');
    expect(q('superautorama-editor-stage')?.closest('[hidden]')).not.toBeNull();
  });

  it('clears a drawing left in the field while Track is a preset', () => {
    const h = harness({ value: ELLIPSE, values: { trackPreset: 'rectangle', lanes: 5 } });
    mount(h);
    q('superautorama-editor-discard')?.click();
    expect(h.changes).toEqual([undefined]);
    expect(q('superautorama-editor-notice')?.hidden).toBe(true);
  });

  it('saves a drawing with its flat crossings and starts from it again', () => {
    const h = harness();
    mount(h);
    const select = q('superautorama-editor-preset') as HTMLSelectElement | null;
    const name = q('superautorama-editor-name') as HTMLInputElement | null;
    if (!select || !name) throw new Error('no select or name');
    select.value = 'figure8Flat';
    select.dispatchEvent(new Event('change'));
    name.value = 'Crash eight';
    name.dispatchEvent(new Event('input'));
    q('superautorama-editor-save-button')?.click();
    q('superautorama-editor-clear')?.click();
    select.value = 'saved:Crash eight';
    select.dispatchEvent(new Event('change'));
    expect(h.changes.at(-1)).toEqual({ points: TRACK_PRESETS.figure8.points, flat: [0] });
    window.localStorage.clear();
  });

  it('saves the drawing by name, asks before replacing it, and starts from it again', () => {
    const h = harness({ value: ELLIPSE });
    mount(h);
    const name = q('superautorama-editor-name') as HTMLInputElement | null;
    if (!name) throw new Error('no name input');
    const message = () => q('superautorama-editor-save-message')?.textContent;
    name.value = 'Ellipse';
    name.dispatchEvent(new Event('input'));
    q('superautorama-editor-save-button')?.click();
    expect(message()).toBe('Saved “Ellipse” in this browser.');
    const select = q('superautorama-editor-preset') as HTMLSelectElement | null;
    if (!select) throw new Error('no select');
    expect([...select.querySelectorAll('optgroup')].map((group) => group.label)).toEqual([
      'Built-in tracks',
      'Saved tracks',
    ]);

    q('superautorama-editor-clear')?.click();
    q('superautorama-editor-save-button')?.click();
    // Nothing to save: the button is disabled while the drawing is empty.
    expect(message()).toBe('Saved “Ellipse” in this browser.');

    select.value = 'saved:Ellipse';
    select.dispatchEvent(new Event('change'));
    expect(h.changes.at(-1)).toEqual(ELLIPSE);
    expect(handles()).toHaveLength(16);
    expect(name.value).toBe('Ellipse');

    q('superautorama-editor-save-button')?.click();
    expect(message()).toContain('already saved');
    expect(q('superautorama-editor-replace')?.hidden).toBe(false);
    q('superautorama-editor-cancel')?.click();
    expect(q('superautorama-editor-replace')?.hidden).toBe(true);
    q('superautorama-editor-delete-saved')?.click();
    expect(message()).toBe('Deleted “Ellipse”.');
    expect(select.querySelectorAll('optgroup')).toHaveLength(1);
    window.localStorage.clear();
  });

  it('removes everything it created on unmount', async () => {
    const h = harness({ value: ELLIPSE });
    const fake = fakeRenderer();
    const element = mount(h, fake.renderer);
    expect(element.children.length).toBeGreaterThan(0);
    expect(h.listeners.size).toBe(1);
    unmount?.();
    unmount = null;
    expect(element.childNodes).toHaveLength(0);
    expect(h.listeners.size).toBe(0);
    expect(fake.calls).toContain('destroy');
    const drawn = fake.scenes.length;
    await frame();
    expect(fake.scenes.length).toBe(drawn);
  });
});
