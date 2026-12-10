// @vitest-environment happy-dom
import type {
  ExperienceEvent,
  ExperienceUiContext,
  ExperienceUiSnapshot,
} from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../catalogs.js';
import {
  BUTTONS,
  FIREWATER_COMMANDS,
  FIREWATER_EVENTS,
  type Element as Role,
  type FirewaterPrivateState,
  type FirewaterPublicState,
} from '../contracts.js';
import { levelTimeLimitMs } from '../rules/level.js';
import { privateStateOf } from '../rules/state.js';
import { builtInLevel, lobbyPublicState } from '../rules/test-support.js';
import { DEATH_VIBRATION } from './controller-view.js';
import { mount, SHARED_ON_PHONE } from './controller.js';
import { MIN_GAP_MS } from './input-sender.js';

type Context = ExperienceUiContext<FirewaterPublicState, FirewaterPrivateState>;
type Snapshot = ExperienceUiSnapshot<FirewaterPublicState, FirewaterPrivateState>;

const level = builtInLevel(0);
const ANA = { participantId: 'p-ana', nickname: 'Ana' };
const ROLES: FirewaterPublicState['roles'] = {
  fire: { participantId: 'p-ana', nickname: 'Ana', online: true },
  water: { participantId: 'p-bia', nickname: 'Bia', online: true },
};

function state(overrides: Partial<FirewaterPublicState> = {}): FirewaterPublicState {
  return {
    ...lobbyPublicState({
      level,
      levelIndex: 0,
      hearts: 3,
      timeLimitMs: levelTimeLimitMs(level),
      roles: ROLES,
    }),
    ...overrides,
  };
}

const PLAYING = (): FirewaterPublicState => state({ phase: 'playing', attempt: 1, tick: 600 });

function harness(
  shared: FirewaterPublicState | null,
  options: {
    role?: Role | null;
    seat?: boolean;
    isHost?: boolean;
    locale?: Locale;
    own?: FirewaterPrivateState | null;
  } = {},
) {
  const role = options.role === undefined ? 'fire' : options.role;
  const seat = options.seat ?? true;
  const ownOf = (next: FirewaterPublicState | null) =>
    next && seat ? privateStateOf(next, level, role) : null;
  let snapshot: Snapshot = {
    instanceStatus: 'RUNNING',
    connection: 'connected',
    participants: [],
    publicState: shared,
    privateState: options.own === undefined ? ownOf(shared) : options.own,
  };
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(event: ExperienceEvent) => void>();
  const sendCommand = vi.fn<Context['sendCommand']>(() => Promise.resolve({ ok: true }));
  const locale = options.locale ?? 'en-GB';
  const context: Context = {
    role: 'controller',
    experienceKey: 'vuoo.firewater',
    locale,
    t: createTestTranslator(locale, catalogs),
    configuration: { startLevel: '1', hearts: 3 },
    ...(seat ? { me: ANA } : {}),
    viewer: { participantId: seat ? ANA.participantId : null, isHost: options.isHost ?? false },
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    onEvent: (listener) => {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
    sendCommand,
  };
  let eventId = 0;
  return {
    context,
    sendCommand,
    listeners,
    eventListeners,
    /** Publishes a new public state and the private state derived from it (or the one given). */
    update(next: FirewaterPublicState, own?: FirewaterPrivateState, extra: Partial<Snapshot> = {}) {
      snapshot = { ...snapshot, publicState: next, privateState: own ?? ownOf(next), ...extra };
      listeners.forEach((listener) => {
        listener();
      });
    },
    emit(type: string, payload: unknown) {
      eventId += 1;
      const event: ExperienceEvent = { type, eventId: `e${String(eventId)}`, payload };
      eventListeners.forEach((listener) => {
        listener(event);
      });
    },
    /** Button masks sent so far, in order. */
    masks() {
      return sendCommand.mock.calls.map(([, payload]) => (payload as { buttons: number }).buttons);
    },
  };
}

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const root = () => q('firewater-controller');
const text = (node: HTMLElement | null = root()) => node?.textContent ?? '';
const visible = (node: Element | null) => node !== null && node.closest('[hidden]') === null;
const zone = (name: string) => {
  const node = document.querySelector<HTMLElement>(`[data-button="${name}"]`);
  if (!node) throw new Error(`no ${name} zone`);
  return node;
};

function pointer(target: Element, type: string, pointerId: number, at: [number, number] = [0, 0]) {
  target.dispatchEvent(
    new PointerEvent(type, {
      pointerId,
      clientX: at[0],
      clientY: at[1],
      bubbles: true,
      cancelable: true,
    }),
  );
}

describe('Fire x Water phone', () => {
  let vibrate: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    vi.useFakeTimers();
    vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { value: vibrate, configurable: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('never shows the level on the phone', () => {
    expect(SHARED_ON_PHONE).toBe(false);
  });

  describe('screens', () => {
    it('lobby: "You are Fire" on the element colour, waiting for the partner', () => {
      const game = harness(state({ roles: { ...ROLES, water: null } }));
      mount(document.body, game.context);
      expect(root()?.dataset.screen).toBe('lobby');
      expect(root()?.dataset.element).toBe('fire');
      expect(text()).toContain('You are Fire');
      expect(text()).toContain('Lava is safe for you');
      expect(text()).toContain('Waiting for your partner to join…');
      expect(text()).toContain('Level 1: First Steps');
      expect(visible(zone('jump'))).toBe(false);
    });

    it('lobby: waiting for the host once both players are here', () => {
      const game = harness(state(), { role: 'water' });
      mount(document.body, game.context);
      expect(root()?.dataset.element).toBe('water');
      expect(text()).toContain('You are Water');
      expect(text()).toContain('Waiting for the host to start the level');
    });

    it('countdown: 3-2-1 over controls that are already live', () => {
      const game = harness(
        state({ phase: 'countdown', attempt: 1, tick: 10, countdownEndTick: 180 }),
      );
      mount(document.body, game.context);
      expect(root()?.dataset.screen).toBe('countdown');
      expect(text(q('firewater-banner'))).toContain('3');
      expect(text(q('firewater-banner'))).toContain('Get ready!');
      game.update(state({ phase: 'countdown', attempt: 1, tick: 130, countdownEndTick: 180 }));
      expect(document.querySelector('.fw-ph-big')?.textContent).toBe('1');
      expect(visible(zone('right'))).toBe(true);
      pointer(zone('right'), 'pointerdown', 1);
      expect(game.sendCommand).toHaveBeenCalledWith(FIREWATER_COMMANDS.inputSet, {
        buttons: BUTTONS.right,
        seq: 1,
      });
    });

    it('playing: four labelled zones, hearts and gems, and no banner', () => {
      const shared = PLAYING();
      const game = harness(shared, {
        own: { ...privateStateOf(shared, level, 'fire'), gems: { collected: 1, total: 4 } },
      });
      mount(document.body, game.context);
      expect(root()?.dataset.screen).toBe('playing');
      expect(root()?.dataset.controls).toBe('true');
      expect(zone('left').getAttribute('aria-label')).toBe('Move left');
      expect(zone('right').getAttribute('aria-label')).toBe('Move right');
      expect(zone('jump').getAttribute('aria-label')).toBe('Jump');
      expect(zone('action').getAttribute('aria-label')).toBe('Action');
      expect(q('firewater-hearts')?.getAttribute('aria-label')).toBe('3 hearts');
      expect(document.querySelectorAll('.fw-ph-heart[data-filled="true"]')).toHaveLength(3);
      expect(text(q('firewater-gems'))).toBe('Gems: 1/4');
      expect(visible(q('firewater-banner'))).toBe(false);
      expect(visible(q('firewater-message'))).toBe(false);
    });

    it('dead: "Respawning…", one heart fewer, and a vibration on the player’s own death only', () => {
      const shared = PLAYING();
      const game = harness(shared);
      mount(document.body, game.context);
      game.emit(FIREWATER_EVENTS.playerDied, { element: 'water', cause: 'lava', heartsLeft: 2 });
      expect(vibrate).not.toHaveBeenCalled();

      const dead = state({
        phase: 'playing',
        attempt: 1,
        tick: 700,
        characters: {
          ...shared.characters,
          fire: { ...shared.characters.fire, alive: false, respawnSteps: 90, hearts: 2 },
        },
      });
      game.update(dead);
      game.emit(FIREWATER_EVENTS.playerDied, { element: 'fire', cause: 'water', heartsLeft: 2 });
      expect(vibrate).toHaveBeenCalledTimes(1);
      expect(vibrate).toHaveBeenCalledWith(DEATH_VIBRATION);
      expect(text(q('firewater-banner'))).toContain('Respawning…');
      expect(text(q('firewater-banner'))).toContain('Water! Only Water can cross it.');
      expect(q('firewater-hearts')?.getAttribute('aria-label')).toBe('2 hearts');
      expect(document.querySelectorAll('.fw-ph-heart[data-filled="true"]')).toHaveLength(2);
      expect(document.querySelector('.fw-ph-heart[data-lost-now="true"]')).not.toBeNull();
      // The controls stay live: holding a direction through the respawn is up to the player.
      expect(visible(zone('right'))).toBe(true);

      game.update(
        state({
          ...dead,
          characters: {
            ...dead.characters,
            fire: { ...dead.characters.fire, alive: true, respawnSteps: 0 },
          },
        }),
      );
      expect(visible(q('firewater-banner'))).toBe(false);
    });

    it('paused: "Waiting for <nickname>…"', () => {
      const game = harness(state({ phase: 'paused', attempt: 1, waitingFor: 'p-bia' }));
      mount(document.body, game.context);
      expect(root()?.dataset.screen).toBe('paused');
      expect(text(q('firewater-banner'))).toContain('Waiting for Bia…');
    });

    it('paused by the host: says so until the host resumes', () => {
      const game = harness(state({ phase: 'paused', attempt: 1, pausedByHost: true }));
      mount(document.body, game.context);
      expect(root()?.dataset.screen).toBe('paused');
      expect(text(q('firewater-banner'))).toContain('The host paused the level');
      expect(text(q('firewater-banner'))).toContain(
        'The level carries on when the host resumes it.',
      );
    });

    it('cleared: the level summary with its time and the hearts each player has left', () => {
      const shared = PLAYING();
      const game = harness(
        state({
          phase: 'cleared',
          attempt: 1,
          outcome: { result: 'cleared', reason: null, timeMs: 83_400 },
          characters: {
            fire: { ...shared.characters.fire, hearts: 2 },
            water: { ...shared.characters.water, hearts: 1 },
          },
        }),
      );
      mount(document.body, game.context);
      const message = q('firewater-message');
      expect(visible(message)).toBe(true);
      expect(text(message)).toContain('Level cleared!');
      expect(text(message)).toContain('Level 1: First Steps');
      expect(text(message)).toContain('Time: 1:23');
      expect(text(message)).toContain('2 hearts left');
      expect(text(message)).toContain('1 heart left');
      expect(text(message)).toContain('Waiting for the host to start the next level');
      expect(visible(zone('jump'))).toBe(false);
    });

    it('failed: the reason and the time played', () => {
      const game = harness(
        state({
          phase: 'failed',
          attempt: 1,
          outcome: { result: 'failed', reason: 'hearts', timeMs: 42_000 },
        }),
      );
      mount(document.body, game.context);
      const message = text(q('firewater-message'));
      expect(message).toContain('Level failed');
      expect(message).toContain('Out of hearts');
      expect(message).toContain('Time played: 0:42');
      expect(message).toContain('Waiting for the host to restart the level');
    });

    it('finished: each cleared level’s time and the total, the last level reached before the others', () => {
      const game = harness(
        state({
          phase: 'finished',
          levelIndex: 4,
          attempt: 1,
          outcome: { result: 'cleared', reason: null, timeMs: 100_000 },
          clears: [
            { levelIndex: 0, timeMs: 61_000 },
            { levelIndex: 1, timeMs: 75_000 },
            { levelIndex: 4, timeMs: 100_000 },
          ],
        }),
      );
      mount(document.body, game.context);
      const message = text(q('firewater-message'));
      expect(message).toContain('You cleared the last level!');
      expect(message).not.toContain('every level');
      expect(message).toContain('Level 1: First Steps');
      expect(message).toContain('1:01');
      expect(message).toContain('Level 5: Together');
      expect(message).toContain('1:40');
      expect(message).toContain('Total time: 3:56');
    });

    it('a participant without a role gets a short message and no controls', () => {
      const others: FirewaterPublicState['roles'] = {
        fire: { participantId: 'p-carl', nickname: 'Carl', online: true },
        water: { participantId: 'p-bia', nickname: 'Bia', online: true },
      };
      const game = harness(state({ roles: others, phase: 'playing' }), { role: null });
      mount(document.body, game.context);
      expect(root()?.dataset.screen).toBe('noRole');
      expect(root()?.dataset.element).toBeUndefined();
      expect(text()).toContain('Both characters are taken. Watch the big screen!');
      expect(visible(zone('jump'))).toBe(false);
    });

    it('a host without a seat is pointed to the big screen', () => {
      mount(document.body, harness(state(), { seat: false, isHost: true }).context);
      expect(root()?.dataset.screen).toBe('host');
      expect(text()).toContain('You are the host');
    });

    it('asks to turn the phone sideways on the screens with controls', () => {
      const game = harness(state());
      mount(document.body, game.context);
      expect(text(q('firewater-rotate'))).toBe('Turn your phone sideways to play');
      expect(root()?.dataset.controls).toBe('false');
      game.update(PLAYING());
      expect(root()?.dataset.controls).toBe('true');
    });

    it('renders in the room locale', () => {
      mount(document.body, harness(PLAYING(), { locale: 'pt-BR' }).context);
      expect(zone('jump').getAttribute('aria-label')).toBe(
        catalogs['pt-BR']['firewater.controls.jump'],
      );
      expect(zone('left').getAttribute('aria-label')).toBe(
        catalogs['pt-BR']['firewater.controls.left'],
      );
    });
  });

  describe('controls', () => {
    it('sends the held zones as a bitmask, two pointers at once', () => {
      const game = harness(PLAYING());
      mount(document.body, game.context);
      pointer(zone('right'), 'pointerdown', 1);
      expect(zone('right').dataset.down).toBe('true');
      pointer(zone('jump'), 'pointerdown', 2);
      vi.advanceTimersByTime(MIN_GAP_MS);
      expect(game.sendCommand).toHaveBeenLastCalledWith(FIREWATER_COMMANDS.inputSet, {
        buttons: BUTTONS.right | BUTTONS.jump,
        seq: 2,
      });
      pointer(zone('jump'), 'pointerup', 2);
      vi.advanceTimersByTime(MIN_GAP_MS);
      pointer(zone('action'), 'pointerdown', 3);
      vi.advanceTimersByTime(MIN_GAP_MS);
      pointer(zone('right'), 'pointerup', 1);
      pointer(zone('action'), 'pointerup', 3);
      vi.advanceTimersByTime(500);
      expect(game.masks()).toEqual([
        BUTTONS.right,
        BUTTONS.right | BUTTONS.jump,
        BUTTONS.right,
        BUTTONS.right | BUTTONS.action,
        0,
      ]);
      expect(zone('right').dataset.down).toBe('false');
    });

    it('never loses a quick jump tap', () => {
      const game = harness(PLAYING());
      mount(document.body, game.context);
      pointer(zone('left'), 'pointerdown', 1);
      pointer(zone('jump'), 'pointerdown', 2);
      pointer(zone('jump'), 'pointerup', 2);
      vi.advanceTimersByTime(500);
      expect(game.masks()).toEqual([BUTTONS.left, BUTTONS.left | BUTTONS.jump, BUTTONS.left]);
    });

    it('releases every button on pointercancel', () => {
      const game = harness(PLAYING());
      mount(document.body, game.context);
      pointer(zone('left'), 'pointerdown', 1);
      pointer(zone('jump'), 'pointerdown', 2);
      vi.advanceTimersByTime(MIN_GAP_MS);
      pointer(zone('jump'), 'pointercancel', 2);
      vi.advanceTimersByTime(500);
      expect(game.masks().at(-1)).toBe(0);
      expect(zone('left').dataset.down).toBe('false');
      expect(zone('jump').dataset.down).toBe('false');
    });

    it('releases a button when its pointer capture is lost', () => {
      const game = harness(PLAYING());
      mount(document.body, game.context);
      pointer(zone('right'), 'pointerdown', 4);
      vi.advanceTimersByTime(MIN_GAP_MS);
      pointer(zone('right'), 'lostpointercapture', 4);
      vi.advanceTimersByTime(500);
      expect(game.masks()).toEqual([BUTTONS.right, 0]);
    });

    it('a finger sliding onto another zone presses it, and off every zone releases', () => {
      const game = harness(PLAYING());
      mount(document.body, game.context);
      const boxes: Record<string, [number, number, number, number]> = {
        left: [0, 100, 200, 400],
        right: [210, 100, 410, 400],
        action: [600, 100, 800, 400],
        jump: [810, 100, 1010, 400],
      };
      const rect = ([left, top, right, bottom]: [number, number, number, number]) =>
        ({ left, top, right, bottom, width: right - left, height: bottom - top }) as DOMRect;
      for (const [name, box] of Object.entries(boxes)) {
        zone(name).getBoundingClientRect = () => rect(box);
      }
      const pad = zone('left').closest<HTMLElement>('.fw-ph-pad');
      if (!pad) throw new Error('no pad');
      pad.getBoundingClientRect = () => rect([0, 100, 1010, 400]);

      pointer(zone('left'), 'pointerdown', 1, [100, 300]);
      pointer(pad, 'pointermove', 1, [300, 300]);
      expect(zone('left').dataset.down).toBe('false');
      expect(zone('right').dataset.down).toBe('true');
      vi.advanceTimersByTime(MIN_GAP_MS);
      pointer(pad, 'pointermove', 1, [300, 50]);
      expect(zone('right').dataset.down).toBe('false');
      vi.advanceTimersByTime(500);
      expect(game.masks()).toEqual([BUTTONS.left, BUTTONS.right, 0]);
    });

    it('clears every button at once when the page is hidden', () => {
      const game = harness(PLAYING());
      mount(document.body, game.context);
      pointer(zone('right'), 'pointerdown', 1);
      pointer(zone('jump'), 'pointerdown', 2);
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      expect(game.masks()).toEqual([BUTTONS.right, 0]);
      expect(zone('right').dataset.down).toBe('false');
    });

    it('sends nothing outside countdown, playing and paused, and stops when the level ends', () => {
      const game = harness(state());
      mount(document.body, game.context);
      pointer(zone('jump'), 'pointerdown', 1);
      expect(game.sendCommand).not.toHaveBeenCalled();

      game.update(PLAYING());
      pointer(zone('right'), 'pointerdown', 2);
      game.update(
        state({
          phase: 'cleared',
          attempt: 1,
          outcome: { result: 'cleared', reason: null, timeMs: 1000 },
        }),
      );
      vi.advanceTimersByTime(500);
      // The server refuses input after the clear and clears it for the next level: nothing to release.
      expect(game.masks()).toEqual([BUTTONS.right]);
      expect(zone('right').dataset.down).toBe('false');
    });

    it('sends nothing while the experience is not running, and asks for a fresh press once it runs', () => {
      const game = harness(PLAYING());
      mount(document.body, game.context);
      pointer(zone('right'), 'pointerdown', 1);
      expect(game.masks()).toEqual([BUTTONS.right]);
      game.update(PLAYING(), undefined, { instanceStatus: 'STOPPED' });
      expect(root()?.querySelector('.fw-ph-pad')?.getAttribute('data-live')).toBe('false');
      expect(zone('right').dataset.down).toBe('false');
      pointer(zone('jump'), 'pointerdown', 2);
      vi.advanceTimersByTime(1000);
      expect(game.masks()).toEqual([BUTTONS.right]);
      game.update(PLAYING(), undefined, { instanceStatus: 'RUNNING' });
      pointer(zone('left'), 'pointerdown', 3);
      vi.advanceTimersByTime(MIN_GAP_MS);
      expect(game.masks()).toEqual([BUTTONS.right, BUTTONS.left]);
    });

    it('resends the buttons still held when the level restarts: the server released them', () => {
      const game = harness(PLAYING());
      mount(document.body, game.context);
      pointer(zone('right'), 'pointerdown', 1);
      vi.advanceTimersByTime(500);
      expect(game.masks()).toEqual([BUTTONS.right]);
      game.emit(FIREWATER_EVENTS.levelStarted, { levelIndex: 0, attempt: 2 });
      vi.advanceTimersByTime(MIN_GAP_MS);
      expect(game.sendCommand).toHaveBeenLastCalledWith(FIREWATER_COMMANDS.inputSet, {
        buttons: BUTTONS.right,
        seq: 2,
      });
      // The state of the new attempt follows the event: nothing more to send.
      game.update(state({ phase: 'countdown', attempt: 2, tick: 700, countdownEndTick: 880 }));
      vi.advanceTimersByTime(500);
      expect(game.masks()).toEqual([BUTTONS.right, BUTTONS.right]);
      expect(zone('right').dataset.down).toBe('true');
    });

    it('resends the buttons still held when only the state shows a new attempt or level', () => {
      const game = harness(PLAYING());
      mount(document.body, game.context);
      pointer(zone('left'), 'pointerdown', 1);
      pointer(zone('action'), 'pointerdown', 2);
      vi.advanceTimersByTime(500);
      game.update(state({ phase: 'countdown', attempt: 2, tick: 700, countdownEndTick: 880 }));
      vi.advanceTimersByTime(500);
      game.update(
        state({ phase: 'paused', levelIndex: 1, attempt: 1, tick: 900, waitingFor: 'p-bia' }),
      );
      vi.advanceTimersByTime(500);
      expect(game.masks()).toEqual([
        BUTTONS.left,
        BUTTONS.left | BUTTONS.action,
        BUTTONS.left | BUTTONS.action,
        BUTTONS.left | BUTTONS.action,
      ]);
    });

    it('sends nothing while reconnecting', () => {
      const game = harness(PLAYING());
      mount(document.body, game.context);
      game.update(PLAYING(), undefined, { connection: 'reconnecting' });
      pointer(zone('jump'), 'pointerdown', 1);
      expect(game.sendCommand).not.toHaveBeenCalled();
      expect(
        q('firewater-controller')?.querySelector('.fw-ph-pad')?.getAttribute('data-live'),
      ).toBe('false');
    });
  });

  it('unmounts cleanly: releases what is held and drops every listener', () => {
    const game = harness(PLAYING());
    const unmount = mount(document.body, game.context);
    pointer(zone('right'), 'pointerdown', 1);
    unmount();
    expect(document.body.children).toHaveLength(0);
    expect(game.masks()).toEqual([BUTTONS.right, 0]);
    expect(game.listeners.size).toBe(0);
    expect(game.eventListeners.size).toBe(0);
    vi.advanceTimersByTime(500);
    expect(game.masks()).toEqual([BUTTONS.right, 0]);
  });
});
