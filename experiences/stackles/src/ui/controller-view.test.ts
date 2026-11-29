// @vitest-environment happy-dom
import type { ExperienceUiContext, ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../catalogs.js';
import { BUTTONS, type StacklesPublicState } from '../contracts.js';
import { viewOf } from './controller-model.js';
import { mount } from './controller.js';

const ME = { participantId: 'p-ana', nickname: 'Ana' };

function publicState(overrides: Partial<StacklesPublicState> = {}): StacklesPublicState {
  return {
    phase: 'playing',
    level: 1,
    tick: 0,
    cam: 0,
    cp: 0,
    open: false,
    star: { x: 0, y: 0, held: false },
    bodies: [],
    players: [{ id: ME.participantId, n: 3, on: true }],
    ...overrides,
  };
}

function harness(initial: { n: number; state: StacklesPublicState; locale?: Locale }) {
  let snapshot: ExperienceUiSnapshot = {
    instanceStatus: 'RUNNING',
    connection: 'connected',
    participants: [],
    publicState: initial.state,
    privateState: { n: initial.n },
  };
  const listeners = new Set<() => void>();
  const sendCommand = vi.fn<ExperienceUiContext['sendCommand']>(() =>
    Promise.resolve({ ok: true }),
  );
  const context: ExperienceUiContext = {
    role: 'controller',
    experienceKey: 'vuoo.stackles',
    locale: initial.locale ?? 'en-GB',
    t: createTestTranslator(initial.locale ?? 'en-GB', catalogs),
    configuration: { playersOnStage: 8 },
    me: ME,
    viewer: { participantId: ME.participantId, isHost: false },
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onEvent: () => () => undefined,
    sendCommand,
  };
  return {
    context,
    sendCommand,
    update(next: Partial<ExperienceUiSnapshot>) {
      snapshot = { ...snapshot, ...next };
      listeners.forEach((listener) => {
        listener();
      });
    },
  };
}

function press(target: Element, pointerId: number, type: 'pointerdown' | 'pointerup') {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  target.dispatchEvent(event);
}

describe('controller screens', () => {
  it('picks the screen from the snapshot', () => {
    const base: ExperienceUiSnapshot = {
      instanceStatus: 'RUNNING',
      connection: 'connected',
      participants: [],
      publicState: publicState({ phase: 'lobby' }),
      privateState: { n: 3 },
    };
    expect(viewOf(base, ME.participantId).screen).toBe('lobby');
    expect(viewOf({ ...base, publicState: publicState() }, ME.participantId).screen).toBe(
      'playing',
    );
    expect(
      viewOf({ ...base, publicState: publicState({ phase: 'complete' }) }, ME.participantId).screen,
    ).toBe('complete');
    expect(viewOf({ ...base, privateState: null }, ME.participantId).screen).toBe('connecting');
    expect(viewOf({ ...base, connection: 'reconnecting' }, ME.participantId).reconnecting).toBe(
      true,
    );
  });

  it('reports the queue position of a waiting participant', () => {
    const state = publicState({
      players: [
        { id: 'p-other', n: 0, on: true },
        { id: ME.participantId, n: 0, on: true },
      ],
    });
    const view = viewOf(
      {
        instanceStatus: 'RUNNING',
        connection: 'connected',
        participants: [],
        publicState: state,
        privateState: { n: 0 },
      },
      ME.participantId,
    );
    expect(view).toMatchObject({ screen: 'queue', queuePosition: 2 });
  });
});

describe('controller view', () => {
  let host: HTMLElement;
  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.append(host);
  });
  afterEach(() => {
    vi.useRealTimers();
    host.remove();
  });

  const button = (name: string) => host.querySelector(`[data-button="${name}"]`) as HTMLElement;

  it('shows the big player badge and the three controls while playing', () => {
    const game = harness({ n: 3, state: publicState() });
    mount(host, game.context);
    expect(host.querySelector('.stk-badge')?.textContent).toBe('3');
    expect(host.querySelector('.stk-pad')?.hasAttribute('hidden')).toBe(false);
    expect(button('left').getAttribute('aria-label')).toBe('Move left');
    expect(button('jump').getAttribute('aria-label')).toBe('Jump');
  });

  it('renders in the room locale', () => {
    const game = harness({ n: 3, state: publicState(), locale: 'pt-BR' });
    mount(host, game.context);
    expect(button('jump').getAttribute('aria-label')).toBe(
      catalogs['pt-BR']['stackles.controller.jump'],
    );
  });

  it('sends only button intentions, as a bitmask with a sequence number', () => {
    const game = harness({ n: 3, state: publicState() });
    mount(host, game.context);
    press(button('right'), 1, 'pointerdown');
    expect(game.sendCommand).toHaveBeenLastCalledWith('stackles.input.set', {
      buttons: BUTTONS.right,
      seq: 1,
    });
    press(button('jump'), 2, 'pointerdown');
    vi.advanceTimersByTime(100);
    expect(game.sendCommand).toHaveBeenLastCalledWith('stackles.input.set', {
      buttons: BUTTONS.right | BUTTONS.jump,
      seq: 2,
    });
    press(button('right'), 1, 'pointerup');
    press(button('jump'), 2, 'pointerup');
    vi.advanceTimersByTime(500);
    expect(game.sendCommand).toHaveBeenLastCalledWith('stackles.input.set', { buttons: 0, seq: 4 });
  });

  it('gives instant local feedback by marking the pressed button', () => {
    const game = harness({ n: 3, state: publicState() });
    mount(host, game.context);
    press(button('left'), 1, 'pointerdown');
    expect(button('left').dataset.down).toBe('true');
    press(button('left'), 1, 'pointerup');
    expect(button('left').dataset.down).toBe('false');
  });

  it('shows the waiting message in the lobby and the queue message when off stage', () => {
    const game = harness({ n: 3, state: publicState({ phase: 'lobby' }) });
    mount(host, game.context);
    expect(host.querySelector('.stk-message h1')?.textContent).toBe('Get ready!');
    expect(host.querySelector('.stk-pad')?.hasAttribute('hidden')).toBe(true);
    game.update({
      privateState: { n: 0 },
      publicState: publicState({ players: [{ id: ME.participantId, n: 0, on: true }] }),
    });
    expect(host.querySelector('.stk-message h1')?.textContent).toBe('You are next in line');
    expect(host.querySelector('.stk-message p')?.textContent).toBe('Your place in the queue: 1');
    expect(host.querySelector('.stk-badge')?.hasAttribute('hidden')).toBe(true);
  });

  it('releases every button when the level ends', () => {
    const game = harness({ n: 3, state: publicState() });
    mount(host, game.context);
    press(button('right'), 1, 'pointerdown');
    game.update({ publicState: publicState({ phase: 'complete' }) });
    vi.advanceTimersByTime(200);
    expect(game.sendCommand).toHaveBeenLastCalledWith('stackles.input.set', {
      buttons: 0,
      seq: 2,
    });
    expect(host.querySelector('.stk-message h1')?.textContent).toBe('Level complete!');
  });

  it('removes everything on unmount', () => {
    const game = harness({ n: 3, state: publicState() });
    const unmount = mount(host, game.context);
    unmount();
    expect(host.children).toHaveLength(0);
  });
});
