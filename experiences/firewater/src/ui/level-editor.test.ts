// @vitest-environment happy-dom
import type { ConfigEditorContext, ConfigEditorValues } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { afterEach, describe, expect, it } from 'vitest';

import { catalogs, LEVEL_NAME_KEYS } from '../catalogs.js';
import { CUSTOM_LEVELS, type CustomLevel } from '../contracts.js';
import { BUILT_IN_LEVELS } from '../rules/levels/index.js';
import { editors } from './editors.js';
import { blankLevel } from './level-editor-model.js';
import { mountLevelsEditor } from './level-editor.js';
import type { Renderer } from './renderer.js';
import type { Scene } from './scene.js';

const t = createTestTranslator('en-GB', catalogs);

function harness(options: { value?: unknown; values?: ConfigEditorValues; locale?: Locale } = {}) {
  const locale = options.locale ?? 'en-GB';
  let values: ConfigEditorValues = options.values ?? { startLevel: '1' };
  const listeners = new Set<() => void>();
  const changes: unknown[] = [];
  const context: ConfigEditorContext = {
    locale,
    t: createTestTranslator(locale, catalogs),
    field: 'customLevels',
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
    /** The levels of the last value the editor gave the form. */
    last: () => changes.at(-1) as CustomLevel[] | undefined,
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

const q = (testId: string): HTMLElement => {
  const node = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  if (!node) throw new Error(`no ${testId}`);
  return node;
};
const text = (testId: string) => q(testId).textContent;
const issueCodes = () =>
  [...q('firewater-editor-status').querySelectorAll<HTMLElement>('li')].map(
    (li) => li.dataset.code,
  );

/** Gives the stage a 16:9 box of 800 × 450 px at the origin: one tile is 25 px. */
function sizeStage(): HTMLElement {
  const stage = q('firewater-editor-stage');
  stage.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 800, height: 450, right: 800, bottom: 450, x: 0, y: 0 }) as DOMRect;
  return stage;
}

function pointer(type: string, [x, y]: [number, number]) {
  sizeStage().dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      clientX: x * 25 + 12.5,
      clientY: y * 25 + 12.5,
      pointerId: 1,
      button: 0,
    }),
  );
}
const clickCell = (cell: [number, number]) => {
  pointer('pointerdown', cell);
  pointer('pointerup', cell);
};
const tool = (name: string) => {
  q(`firewater-editor-tool-${name}`).click();
};
function add(value: string) {
  const select = q('firewater-levels-add') as HTMLSelectElement;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
function change(target: HTMLInputElement | HTMLSelectElement, value: string | boolean) {
  if (typeof value === 'boolean' && target instanceof HTMLInputElement) target.checked = value;
  else target.value = String(value);
  target.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('level editor', () => {
  let unmount: (() => void) | null = null;
  afterEach(() => {
    unmount?.();
    unmount = null;
    document.body.replaceChildren();
    window.localStorage.clear();
  });

  function mount(
    h: ReturnType<typeof harness>,
    renderer = fakeRenderer().renderer,
    download?: (name: string, text: string) => void,
  ) {
    const element = document.createElement('div');
    document.body.append(element);
    unmount = mountLevelsEditor(element, h.context, {
      createRenderer: () => renderer,
      ...(download ? { download } : {}),
    });
    return element;
  }

  it('is the `levels` editor of the editors entrypoint', () => {
    expect(typeof editors.levels).toBe('function');
  });

  it('starts from the field value and draws the level alone, with the editor’s marks on top', () => {
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    expect(fake.calls).toContain('mount');
    expect(text('firewater-levels-row-0')).toContain('Mine');
    expect((q('firewater-editor-name') as HTMLInputElement).value).toBe('Mine');
    const layers = fake.scenes.at(-1)?.layers.map((layer) => layer.name) ?? [];
    expect(layers).not.toContain('hud');
    expect(layers.at(-1)).toBe('overlays');
    expect(text('firewater-levels-summary')).toBe(t('firewater.editor.ready', { count: 1 }));
    expect(h.changes).toEqual([]);
  });

  it('explains that the room’s own levels play after the built-in ones, and checks Start level against them', () => {
    const h = harness({ values: { startLevel: '12' } });
    mount(h);
    expect(text('firewater-levels-intro')).toBe(t('firewater.editor.intro'));
    expect(q('firewater-editor-board').hidden).toBe(true);
    expect(text('firewater-levels-summary')).toContain(
      t('firewater.editor.startBeyond', { start: 12, count: 10 }),
    );
    add('new');
    expect(h.last()?.map((level) => level.name)).toEqual(['My level 1']);
    expect(text('firewater-levels-row-0')).toContain(t('firewater.level.number', { number: 11 }));
    expect(text('firewater-levels-summary')).toContain(
      t('firewater.editor.startBeyond', { start: 12, count: 11 }),
    );
    add('new');
    expect(q('firewater-levels-summary').dataset.valid).toBe('true');
    h.setValues({ startLevel: '13' });
    expect(text('firewater-levels-summary')).toContain(
      t('firewater.editor.startBeyond', { start: 13, count: 12 }),
    );
  });

  it('shows no checks while the room has only the built-in levels and starts on one of them', () => {
    const h = harness();
    mount(h);
    expect(q('firewater-levels-summary').hidden).toBe(true);
  });

  it('paints tiles by dragging over the board', () => {
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    mount(h);
    tool('lava');
    expect(q('firewater-editor-tool-lava').getAttribute('aria-pressed')).toBe('true');
    pointer('pointerdown', [8, 16]);
    pointer('pointermove', [9, 16]);
    pointer('pointermove', [10, 16]);
    pointer('pointerup', [10, 16]);
    pointer('pointermove', [12, 16]);
    expect(h.last()?.[0]?.tiles[16]?.slice(7, 13)).toBe('#LLL##');
  });

  it('places a lever and a platform, sets where the platform moves to and links them', () => {
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    mount(h);
    tool('lever');
    clickCell([6, 15]);
    expect(text('firewater-editor-panel')).toContain(t('firewater.editor.noMovers'));
    tool('platform');
    clickCell([20, 15]);
    expect(text('firewater-editor-help')).toBe(
      t('firewater.editor.help.pickEnd', { piece: 'Platform 1' }),
    );
    clickCell([20, 9]);
    expect(h.last()?.[0]?.movers[0]).toMatchObject({ from: [20, 15], to: [20, 9] });
    const link =
      q('firewater-editor-panel').querySelector<HTMLInputElement>('[data-link="lever-1"]');
    if (!link) throw new Error('no link');
    change(link, true);
    expect(h.last()?.[0]?.movers[0]?.triggeredBy).toEqual(['lever-1']);
    const speed =
      q('firewater-editor-panel').querySelector<HTMLInputElement>('[data-control="speed"]');
    if (!speed) throw new Error('no speed');
    change(speed, '3.2');
    expect(h.last()?.[0]?.movers[0]?.speed).toBe(3);
    q('firewater-editor-remove-piece').click();
    expect(h.last()?.[0]?.movers).toEqual([]);
    expect(q('firewater-editor-panel').hidden).toBe(true);
  });

  it('cancels choosing where a platform moves to with Escape, then leaves the enlarged board', () => {
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    const board = q('firewater-editor-board');
    q('firewater-editor-expand').click();
    expect(board.dataset.expanded).toBe('true');
    expect(fake.calls).toContain('resize');
    tool('gate');
    clickCell([12, 14]);
    expect(q('firewater-editor-help').dataset.picking).toBe('true');
    board.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(q('firewater-editor-help').dataset.picking).toBe('false');
    expect(board.dataset.expanded).toBe('true');
    board.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(board.dataset.expanded).toBe('false');
  });

  it('lists the broken rules of the level and marks the level in the list', () => {
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    mount(h);
    tool('waterSpawn');
    clickCell([9, 7]);
    expect(issueCodes()).toEqual(['NO_GROUND']);
    expect(q('firewater-levels-row-0').dataset.valid).toBe('false');
    expect(text('firewater-levels-summary')).toContain(
      t('firewater.editor.levelHasIssues', { number: 11 }),
    );
    const name = q('firewater-editor-name') as HTMLInputElement;
    name.value = '  ';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    expect(issueCodes()).toEqual(['NAME_MISSING', 'NO_GROUND']);
  });

  it('adds new and built-in levels, reorders them and removes them', () => {
    const h = harness();
    mount(h);
    add('new');
    add('builtin:0');
    const builtIn = BUILT_IN_LEVELS[0];
    if (!builtIn) throw new Error('no built-in level');
    expect(builtIn.id).toBe('first-steps');
    const builtInName = t(LEVEL_NAME_KEYS['first-steps']);
    expect(h.last()?.map((level) => [level.id, level.name])).toEqual([
      ['custom-1', 'My level 1'],
      ['custom-2', builtInName],
    ]);
    expect(h.last()?.[1]?.tiles).toEqual(builtIn.tiles);
    expect(q('firewater-levels-row-1').dataset.selected).toBe('true');
    q('firewater-levels-up-1').click();
    expect(h.last()?.map((level) => level.id)).toEqual(['custom-2', 'custom-1']);
    q('firewater-levels-select-1').click();
    expect((q('firewater-editor-name') as HTMLInputElement).value).toBe('My level 1');
    q('firewater-levels-remove-0').click();
    expect(h.last()?.map((level) => level.id)).toEqual(['custom-1']);
    q('firewater-levels-remove-0').click();
    expect(h.last()).toBeUndefined();
    expect(q('firewater-editor-board').hidden).toBe(true);
  });

  it('forgets the selection of a removed level instead of showing it on the next one', () => {
    const h = harness({ value: [blankLevel('custom-1', 'A'), blankLevel('custom-2', 'B')] });
    mount(h);
    tool('lever');
    clickCell([6, 15]);
    expect(q('firewater-editor-panel').hidden).toBe(false);
    q('firewater-levels-remove-0').click();
    expect((q('firewater-editor-name') as HTMLInputElement).value).toBe('B');
    expect(q('firewater-editor-panel').hidden).toBe(true);
  });

  it('stops adding levels at the room’s limit', () => {
    const h = harness();
    mount(h);
    for (let n = 0; n < CUSTOM_LEVELS.max; n += 1) add('new');
    expect(h.last()).toHaveLength(CUSTOM_LEVELS.max);
    expect((q('firewater-levels-add') as HTMLSelectElement).disabled).toBe(true);
    expect((q('firewater-levels-import') as HTMLButtonElement).disabled).toBe(true);
  });

  it('saves a level in the browser, adds it again from there and deletes it', () => {
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    mount(h);
    expect(q('firewater-levels-forget').hidden).toBe(true);
    q('firewater-levels-save').click();
    expect(text('firewater-levels-message')).toBe(t('firewater.editor.saved', { name: 'Mine' }));
    expect(q('firewater-levels-forget').hidden).toBe(false);
    add('saved:Mine');
    expect(h.last()?.map((level) => [level.id, level.name])).toEqual([
      ['custom-1', 'Mine'],
      ['custom-2', 'Mine'],
    ]);
    q('firewater-levels-forget').click();
    expect(text('firewater-levels-message')).toBe(
      t('firewater.editor.forgotten', { name: 'Mine' }),
    );
    expect(q('firewater-levels-add').querySelector('option[value="saved:Mine"]')).toBeNull();
  });

  it('exports the levels as a file and imports levels from one, up to the room’s limit', async () => {
    const files: [string, string][] = [];
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    mount(h, fakeRenderer().renderer, (name, body) => files.push([name, body]));
    q('firewater-levels-export').click();
    const [exported] = files;
    expect(exported?.[0]).toBe('fire-x-water-levels.json');
    expect(JSON.parse(exported?.[1] ?? '')).toEqual(h.context.value);

    const input = q('firewater-levels-file') as HTMLInputElement;
    const choose = async (body: string) => {
      Object.defineProperty(input, 'files', {
        configurable: true,
        value: [new File([body], 'levels.json', { type: 'application/json' })],
      });
      input.dispatchEvent(new Event('change'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    };
    await choose('not json');
    expect(text('firewater-levels-message')).toBe(t('firewater.editor.importNone'));
    const unnamed: Partial<CustomLevel> = blankLevel('anything', 'x');
    delete unnamed.name;
    await choose(JSON.stringify({ levels: Array.from({ length: 6 }, () => unnamed) }));
    expect(text('firewater-levels-message')).toBe(
      t('firewater.editor.importSome', { count: 4, max: CUSTOM_LEVELS.max }),
    );
    expect(h.last()?.map((level) => level.id)).toEqual([
      'custom-1',
      'custom-2',
      'custom-3',
      'custom-4',
      'custom-5',
    ]);
    expect(h.last()?.[1]?.name).toBe(t('firewater.editor.importedName', { number: 1 }));
  });

  it('speaks the form’s language', () => {
    const h = harness({ locale: 'pt-BR', value: [blankLevel('custom-1', 'Minha')] });
    mount(h);
    const pt = createTestTranslator('pt-BR', catalogs);
    expect(text('firewater-editor-tool-lava')).toBe(pt('firewater.editor.tool.lava'));
    expect(text('firewater-levels-summary')).toBe(pt('firewater.editor.ready', { count: 1 }));
  });

  it('unmounts cleanly and stops listening to the form', () => {
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    const fake = fakeRenderer();
    const element = mount(h, fake.renderer);
    unmount?.();
    unmount = null;
    expect(element.childElementCount).toBe(0);
    expect(fake.calls).toContain('destroy');
    expect(h.listeners.size).toBe(0);
  });
});
