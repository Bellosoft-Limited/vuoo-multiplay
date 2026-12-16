// @vitest-environment happy-dom
import type { ConfigEditorContext, ConfigEditorValues } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { afterEach, describe, expect, it } from 'vitest';

import { catalogs, LEVEL_NAME_KEYS } from '../catalogs.js';
import { CUSTOM_LEVELS, GRID_W, type CustomLevel } from '../contracts.js';
import { BUILT_IN_LEVELS } from '../rules/levels/index.js';
import { editors } from './editors.js';
import { blankLevel, TOOLS } from './level-editor-model.js';
import { mountLevelsEditor } from './level-editor.js';
import type { Renderer } from './renderer.js';
import type { Scene } from './scene.js';

const t = createTestTranslator('en-GB', catalogs);

function harness(options: { value?: unknown; values?: ConfigEditorValues; locale?: Locale } = {}) {
  const locale = options.locale ?? 'en-GB';
  let values: ConfigEditorValues = options.values ?? {};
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

  it('explains that the room’s own levels play after the built-in ones, numbering them from 11', () => {
    const h = harness();
    mount(h);
    expect(text('firewater-levels-intro')).toBe(t('firewater.editor.intro'));
    expect(q('firewater-editor-board').hidden).toBe(true);
    add('new');
    expect(h.last()?.map((level) => level.name)).toEqual(['My level 1']);
    expect(text('firewater-levels-row-0')).toContain(t('firewater.level.number', { number: 11 }));
  });

  it('shows no checks while the room has only the built-in levels', () => {
    const h = harness();
    mount(h);
    expect(q('firewater-levels-summary').hidden).toBe(true);
  });

  it('shows each tool as its piece in the game’s art above its name, drawn once the board has a size', () => {
    const fake = fakeRenderer();
    const own = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    // The test DOM lays nothing out: the icons' boxes get the size they have on screen.
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('fw-ed-icon') ? 56 : 0;
      },
    });
    try {
      const h = harness({ value: [blankLevel('custom-1', 'One'), blankLevel('custom-2', 'Two')] });
      mount(h, fake.renderer);
      const icons = () => fake.scenes.filter((scene) => scene.width < GRID_W);
      // One per tool, Enlarge's, and Export's, Save's and Delete's.
      expect(icons()).toHaveLength(TOOLS.length + 4);
      q('firewater-levels-select-1').click();
      expect(icons()).toHaveLength(TOOLS.length + 4);
      // The panel's links show each piece in its colours.
      tool('lever');
      clickCell([6, 15]);
      tool('platform');
      clickCell([20, 15]);
      clickCell([20, 9]);
      const tags = () => icons().map((scene) => scene.layers[0]?.shapes[0]?.tag);
      expect(tags()).toContain('device-icon:0');
      tool('select');
      clickCell([6, 15]);
      expect(tags()).toContain('mover-icon:0');
    } finally {
      if (own) Object.defineProperty(HTMLElement.prototype, 'clientWidth', own);
      else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
    }
    const acid = q('firewater-editor-tool-acid');
    expect(acid.querySelector('[data-icon="acid"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(acid.textContent).toBe(t('firewater.editor.tool.acid'));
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

  it('removes pieces and then the tiles under them by clicking or dragging with Remove', () => {
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    mount(h);
    tool('fireGem');
    clickCell([9, 15]);
    tool('remove');
    expect(text('firewater-editor-help')).toBe(t('firewater.editor.help.remove'));
    pointer('pointerdown', [8, 15]);
    pointer('pointermove', [9, 15]);
    pointer('pointermove', [9, 16]);
    pointer('pointermove', [10, 16]);
    pointer('pointerup', [10, 16]);
    pointer('pointermove', [12, 16]);
    expect(h.last()?.[0]?.gems).toEqual([]);
    expect(h.last()?.[0]?.tiles[16]?.slice(8, 13)).toBe('#..##');
  });

  it('shows a piece under the pointer in green where it can go and in red where it cannot', () => {
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    const fake = fakeRenderer();
    mount(h, fake.renderer);
    const mark = () =>
      fake.scenes
        .filter((scene) => scene.layers.some((layer) => layer.name === 'overlays'))
        .at(-1)
        ?.layers.find((layer) => layer.name === 'overlays')
        ?.shapes.find((shape) => shape.tag?.startsWith('placement:'));
    tool('lever');
    pointer('pointermove', [15, 12]);
    // In the air: a lever needs ground below.
    expect(mark()).toMatchObject({ tag: 'placement:blocked', x: 15, y: 12, w: 1, h: 1 });
    clickCell([15, 12]);
    expect(h.changes).toEqual([]);
    clickCell([15, 15]);
    const placed = h.last();
    tool('platform');
    pointer('pointermove', [14, 15]);
    expect(mark()).toMatchObject({ tag: 'placement:blocked', x: 14, y: 15, w: 3, h: 1 });
    // A click there does nothing, and says nothing: the red box is the answer.
    clickCell([14, 15]);
    expect(h.last()).toBe(placed);
    expect(text('firewater-editor-help')).toBe(t('firewater.editor.help.platform'));
    pointer('pointermove', [11, 12]);
    expect(mark()).toMatchObject({ tag: 'placement:free', x: 11, y: 12, w: 3, h: 1 });
    clickCell([11, 12]);
    expect(h.last()?.[0]?.movers[0]).toMatchObject({ from: [11, 12], size: [3, 1] });
    // A door takes its tile and the one above; a gem goes nowhere on the platform.
    tool('fireDoor');
    pointer('pointermove', [20, 15]);
    expect(mark()).toMatchObject({ tag: 'placement:free', x: 20, y: 14, w: 1, h: 2 });
    tool('fireGem');
    pointer('pointermove', [12, 12]);
    expect(mark()).toMatchObject({ tag: 'placement:blocked', x: 12, y: 12, w: 1, h: 1 });
    // A tile too: not on a piece, nor above a start.
    tool('wall');
    pointer('pointermove', [5, 5]);
    expect(mark()).toMatchObject({ tag: 'placement:free', x: 5, y: 5 });
    pointer('pointermove', [2, 14]);
    expect(mark()).toMatchObject({ tag: 'placement:blocked', x: 2, y: 14 });
    // The end of the platform's way: not over a door.
    tool('select');
    clickCell([12, 12]);
    q('firewater-editor-pick-end').click();
    pointer('pointermove', [GRID_W - 1, 14]);
    expect(mark()).toMatchObject({ tag: 'placement:free', x: GRID_W - 3, y: 12 });
    tool('platform');
    clickCell([5, 14]);
    pointer('pointermove', [GRID_W - 1, 14]);
    expect(mark()).toMatchObject({ tag: 'placement:blocked', x: GRID_W - 3, y: 14 });
    const before = h.last();
    clickCell([GRID_W - 1, 14]);
    expect(h.last()).toBe(before);
    expect(q('firewater-editor-help').dataset.picking).toBe('true');
    // Select shows the cell alone.
    tool('select');
    pointer('pointermove', [5, 5]);
    expect(mark()).toBeUndefined();
  });

  it('keeps a platform’s size, its field in red, when growing would cover another piece', () => {
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    mount(h);
    tool('fireGem');
    clickCell([15, 12]);
    tool('platform');
    clickCell([11, 12]);
    const width = () => {
      const input =
        q('firewater-editor-panel').querySelector<HTMLInputElement>('[data-control="width"]');
      if (!input) throw new Error('no width');
      return input;
    };
    change(width(), '5');
    expect(h.last()?.[0]?.movers[0]?.size).toEqual([3, 1]);
    expect(width().value).toBe('3');
    expect(width().getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(width());
    change(width(), '4');
    expect(h.last()?.[0]?.movers[0]?.size).toEqual([4, 1]);
    expect(width().hasAttribute('aria-invalid')).toBe(false);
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
    // "Moved by": a button per lever or button, pressed while linked; the focus stays on it.
    const lever = q('firewater-editor-link-lever-1');
    expect(lever.textContent).toBe('Lever 1');
    expect(lever.getAttribute('aria-pressed')).toBe('false');
    lever.click();
    expect(h.last()?.[0]?.movers[0]?.triggeredBy).toEqual(['lever-1']);
    expect(q('firewater-editor-link-lever-1').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(q('firewater-editor-link-lever-1'));
    // "Moves", from the lever: a button per platform or gate.
    tool('select');
    clickCell([6, 15]);
    const platform = q('firewater-editor-link-0');
    expect(platform.textContent).toBe('Platform 1');
    expect(platform.getAttribute('aria-pressed')).toBe('true');
    platform.click();
    expect(h.last()?.[0]?.movers[0]?.triggeredBy).toEqual([]);
    q('firewater-editor-link-0').click();
    expect(h.last()?.[0]?.movers[0]?.triggeredBy).toEqual(['lever-1']);
    clickCell([20, 15]);
    const speed =
      q('firewater-editor-panel').querySelector<HTMLInputElement>('[data-control="speed"]');
    if (!speed) throw new Error('no speed');
    change(speed, '3.2');
    expect(h.last()?.[0]?.movers[0]?.speed).toBe(3);
    // A platform stays a platform: the panel has no kind to change.
    expect(q('firewater-editor-panel').querySelector('select')).toBeNull();
    // Pieces go with the Remove tool, not from the panel.
    expect(document.querySelector('[data-testid="firewater-editor-remove-piece"]')).toBeNull();
    tool('remove');
    clickCell([20, 15]);
    expect(h.last()?.[0]?.movers).toEqual([]);
    expect(q('firewater-editor-panel').hidden).toBe(true);
  });

  it('enlarges the board from a button beside Select and Remove, which is no tool', () => {
    const h = harness({ value: [blankLevel('custom-1', 'Mine')] });
    mount(h);
    const expand = q('firewater-editor-expand');
    expect(expand.closest('[data-group="edit"]')).not.toBeNull();
    const row = [...(expand.parentElement?.children ?? [])] as HTMLElement[];
    expect(row.map((node) => node.dataset.testid)).toEqual([
      'firewater-editor-tool-select',
      'firewater-editor-tool-remove',
      'firewater-editor-expand',
      'firewater-levels-export',
      'firewater-levels-save',
      'firewater-levels-forget',
    ]);
    // Export, Save and Delete show their icon above their name, as the tools do.
    for (const action of ['export', 'save', 'forget']) {
      expect(
        q(`firewater-levels-${action}`).querySelector(`[data-icon="${action}"]`),
      ).not.toBeNull();
    }
    expect(q('firewater-levels-forget').textContent).toBe(t('firewater.editor.forgetShort'));
    expect(expand.querySelector('[data-icon="expand"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(expand.textContent).toBe(t('firewater.editor.enlarge'));
    expect(expand.getAttribute('aria-pressed')).toBe('false');
    tool('lava');
    expand.click();
    expect(expand.getAttribute('aria-pressed')).toBe('true');
    expect(expand.textContent).toBe(t('firewater.editor.shrink'));
    expect(expand.querySelector('[data-icon="shrink"]')).not.toBeNull();
    // The tool in use stays.
    expect(q('firewater-editor-tool-lava').getAttribute('aria-pressed')).toBe('true');
    expand.click();
    expect(expand.textContent).toBe(t('firewater.editor.enlarge'));
    expect(q('firewater-editor-board').dataset.expanded).toBe('false');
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
    // The editor refuses a start in the air; a level from elsewhere (imported, saved before) may have one.
    const broken = { ...blankLevel('custom-1', 'Mine'), spawns: { fire: [2, 15], water: [9, 7] } };
    const h = harness({ value: [broken] });
    mount(h);
    expect(issueCodes()).toEqual(['NO_GROUND']);
    expect(q('firewater-levels-row-0').dataset.valid).toBe('false');
    expect(text('firewater-levels-summary')).toContain(
      t('firewater.editor.levelHasIssues', { number: 11 }),
    );
    const name = q('firewater-editor-name') as HTMLInputElement;
    name.value = '  ';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    expect(issueCodes()).toEqual(['NAME_MISSING', 'NO_GROUND']);
    tool('waterSpawn');
    clickCell([6, 15]);
    expect(issueCodes()).toEqual(['NAME_MISSING']);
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

    // Importing is an entry of the add list: picking it opens the file picker, and the list goes back to its prompt.
    const input = q('firewater-levels-file') as HTMLInputElement;
    let opened = 0;
    input.addEventListener('click', () => {
      opened += 1;
    });
    const addList = q('firewater-levels-add') as HTMLSelectElement;
    expect([...addList.options].map((option) => option.value)).toContain('import');
    add('import');
    expect(opened).toBe(1);
    expect(addList.value).toBe('');
    expect(h.last()).toBeUndefined();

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
