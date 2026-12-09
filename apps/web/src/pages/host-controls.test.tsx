// @vitest-environment happy-dom
import type { RoomHostAction } from '@vuoo/contracts';
import type { ExperienceClient, ExperienceUiCommandResult } from '@vuoo/experience-sdk/client';
import { createTranslator, type Catalogs, type Locale } from '@vuoo/i18n';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadExperienceCatalogs } from '../experience-catalogs.js';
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

/** A host client that answers every command with `reply` and records what it sent. */
function hostClient(reply: ExperienceUiCommandResult = { ok: true }) {
  const sent: string[] = [];
  const payloads: unknown[] = [];
  const close = vi.fn();
  const client = {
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
  return { client, sent, payloads, close };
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

  it('shows the button in full, with its name, while the creator is using the screen', () => {
    render(hostClient().client, ACTIONS, 'en-GB', true);
    expect(toggle()?.getAttribute('data-awake')).toBe('true');
    expect(toggle()?.className).toContain('opacity-100');
    expect(toggle()?.querySelector('span')?.className.split(' ')).toContain('inline');
    render(hostClient().client, ACTIONS, 'en-GB', false);
    expect(toggle()?.className).toContain('opacity-40');
    expect(toggle()?.querySelector('span')?.className.split(' ')).toContain('hidden');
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
});
