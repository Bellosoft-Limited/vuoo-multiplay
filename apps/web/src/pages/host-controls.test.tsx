// @vitest-environment happy-dom
import type { RoomHostAction } from '@vuoo/contracts';
import type { ExperienceClient, ExperienceUiCommandResult } from '@vuoo/experience-sdk/client';
import { createTranslator, type Catalogs, type Locale } from '@vuoo/i18n';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadExperienceCatalogs } from '../experience-catalogs.js';
import { currentChoices } from '../host-actions.js';
import { createAdminTranslator, UiLocaleProvider } from '../i18n.js';
import { HostControls } from './host-controls.js';

// The game's host actions on the creator's big screen: a corner button opens them; an action runs on one click unless
// the game declares a confirmation; an action with a list sends the chosen option; a refusal stays on screen.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FIREWATER = 'vuoo.firewater';
/** Play level with the room's levels: the built-in ones, then one of the creator's own (ADR-0020). */
const PLAY: RoomHostAction = {
  command: 'firewater.level.play',
  label: 'firewater.admin.playLevel',
  choice: { label: 'firewater.admin.chooseLevel' },
  options: [
    { value: '1', label: 'firewater.config.startLevel.option.1' },
    { value: '6', label: 'firewater.level.title', params: { number: 6, name: 'Lava Leap' } },
  ],
};
const ACTIONS: readonly RoomHostAction[] = [
  { command: 'firewater.level.start', label: 'firewater.admin.startLevel' },
  {
    command: 'firewater.level.restart',
    label: 'firewater.admin.restartLevel',
    confirm: {
      title: 'firewater.admin.restartTitle',
      description: 'firewater.admin.restartBody',
      action: 'firewater.admin.restartConfirm',
    },
  },
];

let container: HTMLDivElement;
let root: Root;
/** Fire x Water's catalogs, loaded through the app's registry like the controls load them. */
let gameCatalogs: Catalogs;

beforeAll(async () => {
  const loaded = await loadExperienceCatalogs([FIREWATER]);
  gameCatalogs = (loaded[FIREWATER] as { catalogs: Catalogs }).catalogs;
});

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
});

/**
 * A host client that answers every command with `reply` and records what it sent; `setState` delivers a new public
 * state of the game, as the host connection receives it.
 */
function hostClient(reply: ExperienceUiCommandResult = { ok: true }, publicState: unknown = null) {
  const sent: string[] = [];
  const payloads: unknown[] = [];
  const close = vi.fn();
  const listeners = new Set<() => void>();
  let snapshot = { publicState };
  const setState = (state: unknown) => {
    act(() => {
      snapshot = { publicState: state };
      for (const listener of listeners) listener();
    });
  };
  const client = {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    createUiSession: () => ({
      context: {
        sendCommand: (type: string, payload: unknown) => {
          sent.push(type);
          payloads.push(payload);
          return Promise.resolve(reply);
        },
      },
      close,
    }),
  } as unknown as ExperienceClient;
  return { client, sent, payloads, close, setState };
}

function render(
  client: ExperienceClient,
  actions: readonly RoomHostAction[] = ACTIONS,
  locale: Locale = 'en-GB',
  awake = false,
) {
  act(() => {
    root.render(
      <UiLocaleProvider initial={locale}>
        <HostControls client={client} experienceKey={FIREWATER} actions={actions} awake={awake} />
      </UiLocaleProvider>,
    );
  });
}

const toggle = () =>
  container.querySelector<HTMLButtonElement>('[data-testid="host-controls-toggle"]');
const panel = () => container.querySelector('[data-testid="host-controls"]');

/** The panel's button with `text`, once the game's catalogs have loaded. */
async function actionButton(text: string): Promise<HTMLButtonElement> {
  return vi.waitFor(() => {
    const found = [...(panel()?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === text,
    );
    if (!found) throw new Error(`no button ${text}`);
    return found;
  });
}

async function click(element: HTMLElement) {
  await act(async () => {
    element.click();
    await Promise.resolve();
  });
}

const game = (locale: Locale) => createTranslator(locale, gameCatalogs);

describe('host controls on the big screen', () => {
  it('shows nothing when the game declares no host actions', () => {
    render(hostClient().client, []);
    expect(container.innerHTML).toBe('');
  });

  it('opens the game’s actions from the corner button, in the interface language', async () => {
    render(hostClient().client, ACTIONS, 'pt-BR');
    const button = toggle();
    expect(button?.textContent).toBe(createAdminTranslator('pt-BR')('admin.screen.controls'));
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    expect(panel()).toBeNull();

    await click(button as HTMLButtonElement);
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    await actionButton(game('pt-BR')('firewater.admin.startLevel'));
    await actionButton(game('pt-BR')('firewater.admin.restartLevel'));

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await Promise.resolve();
    });
    expect(panel()).toBeNull();
  });

  it('shows the button in full while the creator is using the screen, faint during play', () => {
    render(hostClient().client, ACTIONS, 'en-GB', true);
    expect(toggle()?.getAttribute('data-awake')).toBe('true');
    expect(toggle()?.className).toContain('opacity-100');
    render(hostClient().client, ACTIONS, 'en-GB', false);
    expect(toggle()?.className).toContain('opacity-40');
  });

  it('keeps its name hidden until the creator reaches for it, so it covers nothing of the game', () => {
    for (const awake of [true, false]) {
      render(hostClient().client, ACTIONS, 'en-GB', awake);
      const name = toggle()?.querySelector('span')?.className.split(' ');
      expect(name).toContain('hidden');
      expect(name).toEqual(
        expect.arrayContaining([
          'group-hover:inline',
          'group-focus-visible:inline',
          'group-aria-expanded:inline',
        ]),
      );
    }
  });

  it('runs an action without a confirmation on one click, then gets out of the way', async () => {
    const { client, sent, payloads, close } = hostClient();
    render(client);
    await click(toggle() as HTMLButtonElement);
    await click(await actionButton(game('en-GB')('firewater.admin.startLevel')));
    expect(sent).toEqual(['firewater.level.start']);
    expect(payloads).toEqual([{}]);
    expect(close).toHaveBeenCalled();
    expect(panel()).toBeNull();
  });

  it('asks first for an action the game confirms, and sends nothing on cancel', async () => {
    const { client, sent } = hostClient();
    render(client);
    await click(toggle() as HTMLButtonElement);
    await click(await actionButton(game('en-GB')('firewater.admin.restartLevel')));
    expect(sent).toEqual([]);

    const dialog = container.querySelector('dialog');
    expect(dialog?.textContent).toContain(game('en-GB')('firewater.admin.restartTitle'));
    const buttons = [...(dialog?.querySelectorAll('button') ?? [])];
    const cancel = buttons.find((button) => button.textContent === 'Cancel');
    await click(cancel as HTMLButtonElement);
    expect(sent).toEqual([]);

    await click(await actionButton(game('en-GB')('firewater.admin.restartLevel')));
    const confirm = [...(container.querySelector('dialog')?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === game('en-GB')('firewater.admin.restartConfirm'),
    );
    await click(confirm as HTMLButtonElement);
    expect(sent).toEqual(['firewater.level.restart']);
  });

  it('keeps the panel open with the game’s refusal', async () => {
    const { client } = hostClient({
      ok: false,
      code: 'COMMAND_NOT_ALLOWED',
      message: 'not now',
      retryable: false,
    });
    render(client);
    await click(toggle() as HTMLButtonElement);
    await click(await actionButton(game('en-GB')('firewater.admin.startLevel')));
    expect(panel()).not.toBeNull();
    expect(panel()?.querySelector('[role="alert"]')?.textContent).toBeTruthy();
  });

  it('offers an action with a list as a dropdown of the room’s options, and sends the chosen one', async () => {
    const { client, sent, payloads } = hostClient();
    render(client, [...ACTIONS, PLAY], 'pt-BR');
    await click(toggle() as HTMLButtonElement);
    const play = await actionButton(game('pt-BR')('firewater.admin.playLevel'));
    const group = container.querySelector('[data-testid="host-action-choice"]');
    // The list is named for screen readers only: no visible label beside it.
    expect(group?.querySelector('label')).toBeNull();
    const select = group?.querySelector('select') as HTMLSelectElement;
    expect(select.getAttribute('aria-label')).toBe(game('pt-BR')('firewater.admin.chooseLevel'));
    expect([...select.options].map((option) => option.textContent)).toEqual([
      game('pt-BR')('firewater.config.startLevel.option.1'),
      game('pt-BR')('firewater.level.title', { number: 6, name: 'Lava Leap' }),
    ]);
    await act(async () => {
      select.value = '6';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    await click(play);
    expect(sent).toEqual(['firewater.level.play']);
    expect(payloads).toEqual([{ choice: '6' }]);
    expect(panel()).toBeNull();
  });

  it("shows the option in effect, keeps the host's pick until it changes, then follows the game again", async () => {
    // Play level names the public state's `levelNumber` as the option in effect: the level being played.
    const following: RoomHostAction = {
      ...PLAY,
      choice: { label: 'firewater.admin.chooseLevel', current: 'levelNumber' },
      options: ['1', '2', '3'].map((value) => ({
        value,
        label: `firewater.config.startLevel.option.${value}`,
      })),
    };
    const { client, setState, payloads } = hostClient({ ok: true }, { levelNumber: 2 });
    render(client, [following]);
    await click(toggle() as HTMLButtonElement);
    const select = () => panel()?.querySelector('select') as HTMLSelectElement;
    expect(select().value).toBe('2');

    await act(async () => {
      select().value = '3';
      select().dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    setState({ levelNumber: 2, phase: 'playing' });
    expect(select().value).toBe('3');

    // The game moved to another level: the list shows it, and Play level sends it.
    setState({ levelNumber: 1 });
    expect(select().value).toBe('1');
    await click(await actionButton(game('en-GB')('firewater.admin.playLevel')));
    expect(payloads).toEqual([{ choice: '1' }]);
  });

  it('sends a setting as soon as it is picked when the list is immediate: no button, its name beside it', async () => {
    const hearts: RoomHostAction = {
      command: 'firewater.hearts.set',
      label: 'firewater.admin.setHearts',
      choice: { label: 'firewater.admin.chooseHearts', current: 'heartsChoice', immediate: true },
      options: ['1', '3', '5'].map((value) => ({
        value,
        label: 'firewater.admin.heartsOption',
        params: { count: Number(value) },
      })),
    };
    const { client, sent, payloads } = hostClient({ ok: true }, { heartsChoice: '3' });
    render(client, [hearts]);
    await click(toggle() as HTMLButtonElement);
    const group = await vi.waitFor(() => {
      const found = panel()?.querySelector('[data-testid="host-action-choice"]');
      if (!found?.textContent.includes(game('en-GB')('firewater.admin.chooseHearts'))) {
        throw new Error('catalogs not loaded');
      }
      return found;
    });
    expect(group.querySelector('button')).toBeNull();
    const select = group.querySelector('select') as HTMLSelectElement;
    expect(select.value).toBe('3');
    await act(async () => {
      select.value = '5';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });
    expect(sent).toEqual(['firewater.hearts.set']);
    expect(payloads).toEqual([{ choice: '5' }]);
    // The panel stays open for the next setting.
    expect(panel()).not.toBeNull();
  });
});

describe('the option in effect of a list', () => {
  const action = (current?: string): RoomHostAction => ({
    command: 'game.play',
    label: 'game.play',
    choice: { label: 'game.choose', ...(current === undefined ? {} : { current }) },
    options: [{ value: '1', label: 'game.one' }],
  });

  it('is the named field of the public state, a string or a number, by command', () => {
    expect(currentChoices([action('level')], { level: 4 })).toEqual({ 'game.play': '4' });
    expect(currentChoices([action('level')], { level: 'b' })).toEqual({ 'game.play': 'b' });
  });

  it('is none without a named field, a state, or a string or number there', () => {
    expect(currentChoices([action()], { level: 4 })).toEqual({});
    expect(currentChoices([action('level')], null)).toEqual({});
    expect(currentChoices([action('level')], { level: { n: 4 } })).toEqual({});
    expect(currentChoices([action('level')], { level: Number.NaN })).toEqual({});
    expect(currentChoices([action('toString')], {})).toEqual({});
  });
});
