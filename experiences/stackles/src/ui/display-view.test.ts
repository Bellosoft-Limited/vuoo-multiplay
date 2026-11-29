// @vitest-environment happy-dom
import type {
  ExperienceUiContext,
  ExperienceUiJoin,
  ExperienceUiSnapshot,
} from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../catalogs.js';
import { type StacklesPublicState } from '../contracts.js';
import { mount } from './display.js';

function publicState(overrides: Partial<StacklesPublicState> = {}): StacklesPublicState {
  return {
    phase: 'lobby',
    level: 0,
    tick: 0,
    cam: 0,
    cp: 0,
    open: false,
    star: { x: 0, y: 0, held: false },
    bodies: [],
    players: [
      { id: 'p-ana', n: 1, on: true },
      { id: 'p-bia', n: 2, on: false },
      { id: 'p-cai', n: 0, on: true },
    ],
    ...overrides,
  };
}

const JOIN: ExperienceUiJoin = { url: 'https://play.example/?code=ABC234', publicCode: 'ABC234' };

function harness(
  state: StacklesPublicState,
  locale: Locale = 'en-GB',
  join: ExperienceUiJoin | null = JOIN,
) {
  let snapshot: ExperienceUiSnapshot = {
    instanceStatus: 'RUNNING',
    connection: 'connected',
    participants: [
      { participantId: 'p-ana', nickname: 'Ana', presence: 'CONNECTED' },
      { participantId: 'p-bia', nickname: 'Bia', presence: 'DISCONNECTED' },
      { participantId: 'p-cai', nickname: 'Cai', presence: 'CONNECTED' },
    ],
    publicState: state,
    privateState: null,
  };
  const listeners = new Set<() => void>();
  const context: ExperienceUiContext = {
    role: 'display',
    experienceKey: 'vuoo.stackles',
    locale,
    t: createTestTranslator(locale, catalogs),
    configuration: { playersOnStage: 2 },
    viewer: { participantId: null, isHost: false },
    join,
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onEvent: () => () => undefined,
    sendCommand: () => Promise.resolve({ ok: true }),
  };
  return {
    context,
    update(next: StacklesPublicState) {
      snapshot = { ...snapshot, publicState: next };
      listeners.forEach((listener) => {
        listener();
      });
    },
  };
}

describe('display view', () => {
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

  it('shows the waiting overlay, the players on stage and the queue size in the lobby', () => {
    const game = harness(publicState());
    mount(host, game.context);
    expect(host.querySelector('.stk-overlay h1')?.textContent).toBe(
      'Waiting for the level to start',
    );
    expect(host.querySelector('.stk-overlay p')?.textContent).toBe('Players ready: 2');
    expect([...host.querySelectorAll('.stk-chip')].map((chip) => chip.textContent)).toEqual([
      '1Ana',
      '2Bia',
    ]);
    expect(host.querySelector('.stk-queue')?.textContent).toBe('Waiting in line: 1');
  });

  it('marks players who are offline', () => {
    const game = harness(publicState());
    mount(host, game.context);
    const chips = [...host.querySelectorAll<HTMLElement>('.stk-chip')];
    expect(chips.map((chip) => chip.dataset.online)).toEqual(['true', 'false']);
  });

  it('hides the overlay while playing and shows the level', () => {
    const game = harness(publicState());
    mount(host, game.context);
    game.update(publicState({ phase: 'playing', level: 2 }));
    expect(host.querySelector('.stk-overlay')?.hasAttribute('hidden')).toBe(true);
    expect(host.querySelector('.stk-level')?.textContent).toBe('Level 2');
  });

  it('celebrates when the level is complete', () => {
    const game = harness(publicState({ phase: 'complete', level: 1 }));
    mount(host, game.context);
    expect(host.querySelector('.stk-overlay h1')?.textContent).toBe('Level complete!');
  });

  it('renders in the room locale', () => {
    const game = harness(publicState(), 'pt-BR');
    mount(host, game.context);
    expect(host.querySelector('.stk-overlay h1')?.textContent).toBe(
      catalogs['pt-BR']['stackles.display.waitingTitle'],
    );
  });

  it('shows the join QR Code large in the lobby and as a small card while playing', () => {
    const game = harness(publicState());
    mount(host, game.context);
    const big = host.querySelector<HTMLElement>('[data-testid="stackles-join"]');
    const mini = host.querySelector<HTMLElement>('[data-testid="stackles-join-mini"]');
    expect(big?.hidden).toBe(false);
    expect(big?.querySelector('svg')).not.toBeNull();
    expect(big?.textContent).toContain('Scan to play');
    expect(big?.textContent).toContain('Room code: ABC 234');
    expect(mini?.hidden).toBe(true);
    game.update(publicState({ phase: 'playing', level: 1 }));
    expect(mini?.hidden).toBe(false);
    expect(mini?.querySelector('svg')).not.toBeNull();
  });

  it('shows no join QR Code when the room has no public code', () => {
    const game = harness(publicState(), 'en-GB', null);
    mount(host, game.context);
    expect(host.querySelector<HTMLElement>('[data-testid="stackles-join"]')?.hidden).toBe(true);
    game.update(publicState({ phase: 'playing', level: 1 }));
    expect(host.querySelector<HTMLElement>('[data-testid="stackles-join-mini"]')?.hidden).toBe(
      true,
    );
  });

  it('keeps drawing frames until it is unmounted, then removes everything', () => {
    const game = harness(publicState({ phase: 'playing', level: 1 }));
    const unmount = mount(host, game.context);
    vi.advanceTimersByTime(100);
    unmount();
    expect(host.children).toHaveLength(0);
    expect(() => vi.advanceTimersByTime(100)).not.toThrow();
  });
});
