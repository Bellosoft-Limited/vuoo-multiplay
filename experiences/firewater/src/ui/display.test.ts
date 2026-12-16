// @vitest-environment happy-dom
import type {
  ExperienceEvent,
  ExperienceUiContext,
  ExperienceUiJoin,
  ExperienceUiSnapshot,
} from '@vuoo/experience-sdk/client';
import { createTestTranslator } from '@vuoo/experience-sdk/testing';
import type { Locale } from '@vuoo/i18n';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { catalogs } from '../catalogs.js';
import type { FirewaterPublicState } from '../contracts.js';
import { BUILT_IN_LEVELS } from '../rules/levels/index.js';
import { builtInLevel, lobbyPublicState } from '../rules/test-support.js';
import { mount, mountFirewaterDisplay, SOUND_OFF_KEY } from './display.js';
import { RENDER_DELAY_MS } from './interpolation.js';
import type { Renderer } from './renderer.js';
import type { LayerName, Scene, Shape } from './scene.js';
import {
  SOUND_CHANNELS,
  type SoundBoard,
  type SoundChannel,
  type SoundStatus,
} from './sound-board.js';
import type { Cue, MusicMode } from './sound-cues.js';

const JOIN: ExperienceUiJoin = { url: 'https://vuoo.test/j/ABC234', publicCode: 'ABC234' };
const ROLES: FirewaterPublicState['roles'] = {
  fire: { participantId: 'p-ana', nickname: 'Ana', online: true },
  water: { participantId: 'p-bia', nickname: 'Bia', online: true },
};

function lobby(levelIndex = 1, roles: FirewaterPublicState['roles'] = ROLES): FirewaterPublicState {
  const level = builtInLevel(levelIndex);
  return lobbyPublicState({
    level,
    levelIndex,
    hearts: 3,
    timeLimitMs: 180_000,
    roles,
  });
}

function playing(overrides: Partial<FirewaterPublicState> = {}): FirewaterPublicState {
  return { ...lobby(), phase: 'playing', attempt: 1, tick: 600, ...overrides };
}

function harness(
  state: unknown,
  options: { locale?: Locale; join?: ExperienceUiJoin | null } = {},
) {
  const locale = options.locale ?? 'en-GB';
  let snapshot: ExperienceUiSnapshot<FirewaterPublicState> = {
    instanceStatus: 'RUNNING',
    connection: 'connected',
    participants: [],
    publicState: state as FirewaterPublicState,
    privateState: null,
  };
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(event: ExperienceEvent) => void>();
  const context: ExperienceUiContext<FirewaterPublicState> = {
    role: 'display',
    experienceKey: 'vuoo.firewater',
    locale,
    t: createTestTranslator(locale, catalogs),
    configuration: {},
    viewer: { participantId: null, isHost: false },
    join: options.join === undefined ? JOIN : options.join,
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
    sendCommand: () => Promise.resolve({ ok: true }),
  };
  let sequence = 0;
  return {
    context,
    listeners,
    eventListeners,
    push(next: FirewaterPublicState) {
      snapshot = { ...snapshot, publicState: next };
      for (const listener of listeners) listener();
    },
    emit(type: string, payload: unknown) {
      sequence += 1;
      for (const listener of eventListeners) {
        listener({ type, payload, eventId: `e-${String(sequence)}`, sequence });
      }
    },
  };
}

/** A manual animation frame queue and clock, so frames run exactly when a test says. */
function frames() {
  let queue = new Map<number, FrameRequestCallback>();
  let next = 1;
  let time = 1000;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    queue.set(next, callback);
    return next++;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    queue.delete(id);
  });
  return {
    cancel,
    now: () => time,
    pending: () => queue.size,
    /** Moves the clock on and runs the frames that were waiting. */
    run(ms = 16) {
      time += ms;
      const waiting = queue;
      queue = new Map();
      for (const callback of waiting.values()) callback(time);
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

/**
 * A sound board that records what it is asked to do: `calls` the buttons' and gestures' requests, `played` each cue with
 * its delay, `music` each change of loop. A browser block lifts on any request that turns sound on.
 */
function fakeSound(initial: SoundStatus = 'blocked') {
  const status: Record<SoundChannel, SoundStatus> = { music: initial, effects: initial };
  const listeners = new Set<() => void>();
  const played: [Cue, number | undefined][] = [];
  const music: MusicMode[] = [];
  const calls: string[] = [];
  const changed = () => {
    for (const listener of listeners) listener();
  };
  const unblock = () => {
    for (const channel of SOUND_CHANNELS) {
      if (status[channel] === 'blocked') status[channel] = 'on';
    }
  };
  const board: SoundBoard = {
    status: (channel) => status[channel],
    onChange: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    enable: (channel) => {
      calls.push(`enable:${channel}`);
      unblock();
      status[channel] = 'on';
      changed();
    },
    mute: (channel) => {
      calls.push(`mute:${channel}`);
      status[channel] = 'muted';
      changed();
    },
    unlock: () => {
      calls.push('unlock');
      unblock();
      changed();
    },
    play: (cue, delayMs) => {
      played.push([cue, delayMs]);
    },
    setMusic: (mode) => {
      if (music.at(-1) !== mode) music.push(mode);
    },
    destroy: () => {
      calls.push('destroy');
    },
  };
  return { board, played, calls, music };
}

function flatten(shapes: readonly Shape[]): Shape[] {
  return shapes.flatMap((shape) =>
    shape.kind === 'group' ? [shape, ...flatten(shape.children)] : [shape],
  );
}

const tagsIn = (scene: Scene | undefined, name: LayerName) =>
  flatten(scene?.layers.find((layer) => layer.name === name)?.shapes ?? []).flatMap((shape) =>
    shape.tag === undefined ? [] : [shape.tag],
  );

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const visible = (node: HTMLElement | null) => node !== null && node.closest('[hidden]') === null;

describe('Fire x Water big screen', () => {
  let clock: ReturnType<typeof frames>;
  beforeEach(() => {
    clock = frames();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('mounts through the entrypoint without a 2D canvas (happy-dom) and unmounts cleanly', () => {
    const game = harness(lobby());
    const unmount = mount(document.body, game.context);
    clock.run();
    expect(visible(q('firewater-display'))).toBe(true);
    expect(document.querySelector('canvas')).not.toBeNull();
    unmount();
    expect(document.body.children).toHaveLength(0);
    expect(clock.cancel).toHaveBeenCalled();
    expect(clock.pending()).toBe(0);
    expect(game.listeners.size).toBe(0);
    expect(game.eventListeners.size).toBe(0);
  });

  it('lobby: the level, the free role slot and the large QR Code', () => {
    mount(document.body, harness(lobby(1, { fire: ROLES.fire, water: null })).context);
    expect(q('firewater-level')?.textContent).toBe('Level 2: Hold On');
    expect(q('firewater-phase')?.dataset.phase).toBe('lobby');
    expect(q('firewater-phase')?.textContent).toBe('Waiting for a player…');
    const slots = [...document.querySelectorAll('[data-testid="firewater-status"] li')];
    expect(slots.map((slot) => slot.textContent)).toEqual([
      'FireAna',
      'WaterWaiting for a player…',
    ]);
    const big = q('firewater-join');
    expect(visible(big)).toBe(true);
    expect(big?.dataset.size).toBe('large');
    expect(big?.querySelector('svg')?.getAttribute('aria-label')).toBe(
      'QR Code to join the game: https://vuoo.test/j/ABC234',
    );
    expect(visible(q('firewater-join-mini'))).toBe(false);
  });

  it('follows the phase in the room locale, with the small QR Code during play', () => {
    const roles = {
      fire: ROLES.fire,
      water: { participantId: 'p-bia', nickname: 'Bia', online: false },
    };
    const game = harness(lobby(1, roles), { locale: 'pt-BR' });
    mount(document.body, game.context);
    expect(q('firewater-level')?.textContent).toBe('Fase 2: Segura firme');
    expect(q('firewater-status')?.textContent).toContain('Desconectado');
    game.push(playing({ phase: 'paused', waitingFor: 'p-bia', roles }));
    expect(q('firewater-phase')?.textContent).toBe('Aguardando Bia…');
    game.push(playing({ phase: 'paused', pausedByHost: true, roles }));
    expect(q('firewater-phase')?.textContent).toBe('O anfitri\u00E3o pausou a fase');
    expect(visible(q('firewater-join'))).toBe(false);
    expect(visible(q('firewater-join-mini'))).toBe(true);
    expect(q('firewater-join-mini')?.dataset.size).toBe('small');
  });

  it('states the summaries, with times rounded down', () => {
    const game = harness(lobby());
    mount(document.body, game.context);
    game.push(
      playing({ phase: 'cleared', outcome: { result: 'cleared', reason: null, timeMs: 83_999 } }),
    );
    expect(q('firewater-phase')?.textContent).toBe('Level cleared!');
    expect(q('firewater-summary')?.textContent).toBe('Time: 1:23');
    game.push(
      playing({ phase: 'failed', outcome: { result: 'failed', reason: 'time', timeMs: 180_000 } }),
    );
    expect(q('firewater-summary')?.textContent).toBe("Time's up");
    game.push(
      playing({
        phase: 'finished',
        outcome: { result: 'cleared', reason: null, timeMs: 1000 },
        clears: [
          { levelIndex: 1, timeMs: 60_500 },
          { levelIndex: 2, timeMs: 60_600 },
        ],
      }),
    );
    expect(q('firewater-summary')?.textContent).toBe('Total time: 2:01');
  });

  it('shows no QR Code when the room has no join code', () => {
    const game = harness(lobby(), { join: null });
    mount(document.body, game.context);
    expect(visible(q('firewater-join'))).toBe(false);
    game.push(playing());
    expect(visible(q('firewater-join-mini'))).toBe(false);
  });

  it('ignores a state it cannot read', () => {
    const fake = fakeRenderer();
    const game = harness({ phase: 'nonsense' });
    expect(() =>
      mountFirewaterDisplay(document.body, game.context, {
        createRenderer: () => fake.renderer,
        now: clock.now,
      }),
    ).not.toThrow();
    expect(tagsIn(fake.scenes.at(-1), 'characters')).toEqual([]);
    expect(q('firewater-phase')?.textContent).toBe('');
  });

  it('hands the renderer a scene every frame, and destroys it on unmount', () => {
    const fake = fakeRenderer();
    const game = harness(playing());
    const unmount = mountFirewaterDisplay(document.body, game.context, {
      createRenderer: () => fake.renderer,
      now: clock.now,
    });
    const before = fake.scenes.length;
    clock.run();
    clock.run();
    expect(fake.scenes.length).toBe(before + 2);
    const scene = fake.scenes.at(-1);
    expect(tagsIn(scene, 'characters')).toEqual(['character:water', 'character:fire']);
    expect(tagsIn(scene, 'hud')).toContain('qr:mini');
    unmount();
    expect(fake.calls).toEqual(['mount', 'destroy']);
    clock.run();
    expect(fake.scenes.length).toBe(before + 2);
  });

  it('draws the level in its frame of wall, with the small QR Code over the slot the scene keeps', () => {
    const fake = fakeRenderer();
    mountFirewaterDisplay(document.body, harness(playing()).context, {
      createRenderer: () => fake.renderer,
      now: clock.now,
    });
    clock.run();
    const scene = fake.scenes.at(-1);
    expect(scene).toMatchObject({ width: 34, height: 19 });
    const slot = flatten(scene?.layers.find((layer) => layer.name === 'hud')?.shapes ?? []).find(
      (shape) => shape.tag === 'qr:mini',
    );
    expect(slot?.kind).toBe('rect');
    if (slot?.kind !== 'rect' || !scene) return;
    expect(q('firewater-join-mini')?.style).toMatchObject({
      left: `${(slot.x / scene.width) * 100}%`,
      top: `${(slot.y / scene.height) * 100}%`,
      width: `${(slot.w / scene.width) * 100}%`,
      height: `${(slot.h / scene.height) * 100}%`,
    });
  });

  it('plays effects from events once the delayed drawing reaches them, and clears them on a new level', () => {
    const fake = fakeRenderer();
    const game = harness(playing());
    mountFirewaterDisplay(document.body, game.context, {
      createRenderer: () => fake.renderer,
      now: clock.now,
    });
    game.emit('firewater.player.died', { element: 'water', cause: 'lava', heartsLeft: 2 });
    game.emit('firewater.gem.collected', { element: 'fire', gemIndex: 0, collected: 1, total: 2 });
    game.emit('firewater.door.opened', { element: 'fire' });
    game.emit('firewater.gem.collected', { element: 'fire', gemIndex: 'bad' });
    clock.run(RENDER_DELAY_MS / 2);
    expect(tagsIn(fake.scenes.at(-1), 'effects')).toEqual([]);
    clock.run(RENDER_DELAY_MS);
    expect(tagsIn(fake.scenes.at(-1), 'effects')).toEqual([
      'effect:death',
      'effect:gem',
      'effect:door',
    ]);
    game.emit('firewater.level.started', { levelIndex: 1, attempt: 2 });
    clock.run();
    expect(tagsIn(fake.scenes.at(-1), 'effects')).toEqual([]);
  });

  it('ends effects when they have run their course', () => {
    const fake = fakeRenderer();
    const game = harness(playing());
    mountFirewaterDisplay(document.body, game.context, {
      createRenderer: () => fake.renderer,
      now: clock.now,
    });
    game.emit('firewater.door.opened', { element: 'water' });
    clock.run(RENDER_DELAY_MS + 10);
    expect(tagsIn(fake.scenes.at(-1), 'effects')).toEqual(['effect:door']);
    clock.run(2000);
    expect(tagsIn(fake.scenes.at(-1), 'effects')).toEqual([]);
  });

  const leverLevel = BUILT_IN_LEVELS.findIndex((level) =>
    level.devices.some((device) => device.kind === 'lever'),
  );
  it.runIf(leverLevel >= 0)('clicks a lever seen toggling in the state', () => {
    const level = builtInLevel(leverLevel);
    const lever = level.devices.findIndex((device) => device.kind === 'lever');
    const start = { ...lobby(leverLevel), phase: 'playing' as const, attempt: 1, tick: 600 };
    const fake = fakeRenderer();
    const game = harness(start);
    mountFirewaterDisplay(document.body, game.context, {
      createRenderer: () => fake.renderer,
      now: clock.now,
    });
    clock.run(50);
    game.push({
      ...start,
      tick: 603,
      devices: start.devices.map((on, index) => (index === lever ? !on : on)),
    });
    clock.run(RENDER_DELAY_MS + 10);
    expect(tagsIn(fake.scenes.at(-1), 'effects')).toEqual(['effect:lever']);
  });

  describe('sound', () => {
    const mountWith = (game: ReturnType<typeof harness>, sound: ReturnType<typeof fakeSound>) =>
      mountFirewaterDisplay(document.body, game.context, {
        createRenderer: () => fakeRenderer().renderer,
        now: clock.now,
        createSound: () => sound.board,
      });
    const pointerDown = () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    };
    const musicButton = () => q('firewater-sound-music');
    const effectsButton = () => q('firewater-sound-effects');

    beforeEach(() => {
      localStorage.clear();
    });

    it('has no buttons when the browser has no Web Audio', () => {
      mount(document.body, harness(lobby()).context);
      expect(musicButton()).not.toBeNull();
      expect(visible(musicButton())).toBe(false);
      expect(visible(effectsButton())).toBe(false);
    });

    it('asks for a click on each while blocked, and a gesture anywhere turns the sound on', () => {
      const sound = fakeSound('blocked');
      mountWith(harness(lobby()), sound);
      expect(visible(musicButton())).toBe(true);
      expect(visible(effectsButton())).toBe(true);
      expect(musicButton()?.dataset.status).toBe('blocked');
      expect(musicButton()?.textContent).toContain('Click to turn the music on');
      expect(effectsButton()?.textContent).toContain('Click to turn the sound effects on');

      pointerDown();
      expect(sound.calls).toEqual(['unlock']);
      expect(musicButton()?.getAttribute('aria-label')).toBe('Turn the music off');
      expect(effectsButton()?.getAttribute('aria-label')).toBe('Turn the sound effects off');
      expect(musicButton()?.getAttribute('aria-pressed')).toBe('true');
      expect(musicButton()?.textContent).not.toContain('Turn');
      // Once on, a gesture elsewhere asks for nothing.
      pointerDown();
      expect(sound.calls).toEqual(['unlock']);
    });

    it('turns the music and the effects off and on apart, only from their own buttons', () => {
      const sound = fakeSound('on');
      mountWith(harness(lobby()), sound);
      musicButton()?.click();
      expect(sound.calls).toEqual(['mute:music']);
      expect(musicButton()?.dataset.status).toBe('muted');
      expect(musicButton()?.getAttribute('aria-label')).toBe('Turn the music on');
      expect(musicButton()?.getAttribute('aria-pressed')).toBe('false');
      expect(effectsButton()?.getAttribute('aria-label')).toBe('Turn the sound effects off');

      pointerDown();
      document.body.dispatchEvent(new Event('keydown', { bubbles: true }));
      expect(sound.calls).toEqual(['mute:music']);
      effectsButton()?.click();
      musicButton()?.click();
      expect(sound.calls).toEqual(['mute:music', 'mute:effects', 'enable:music']);
      expect(effectsButton()?.textContent).toBe('🔇');
    });

    it('a click on a button while blocked turns its sound on, not off', () => {
      const sound = fakeSound('blocked');
      mountWith(harness(lobby()), sound);
      const button = effectsButton();
      button?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      button?.click();
      expect(sound.calls).toEqual(['enable:effects']);
    });

    it('remembers on this browser which sounds are off', () => {
      const first = fakeSound('on');
      const unmount = mountWith(harness(lobby()), first);
      musicButton()?.click();
      expect(JSON.parse(localStorage.getItem(SOUND_OFF_KEY) ?? 'null')).toEqual(['music']);
      unmount();

      const second = fakeSound('blocked');
      mountWith(harness(lobby()), second);
      expect(second.calls).toEqual(['mute:music']);
      expect(musicButton()?.dataset.status).toBe('muted');
      expect(effectsButton()?.dataset.status).toBe('blocked');
    });

    it('turns nothing off for a saved value it does not understand', () => {
      localStorage.setItem(SOUND_OFF_KEY, '{"music":false');
      const sound = fakeSound('blocked');
      mountWith(harness(lobby()), sound);
      expect(sound.calls).toEqual([]);
    });

    it('labels the buttons in the room locale', () => {
      mountWith(harness(lobby(), { locale: 'pt-BR' }), fakeSound('blocked'));
      expect(musicButton()?.textContent).toContain(
        catalogs['pt-BR']['firewater.display.musicBlocked'],
      );
      expect(effectsButton()?.textContent).toContain(
        catalogs['pt-BR']['firewater.display.effectsBlocked'],
      );
    });

    it('plays the music of the phase', () => {
      const sound = fakeSound('on');
      const game = harness(lobby());
      mountWith(game, sound);
      expect(sound.music).toEqual(['lobby']);
      game.push({ ...lobby(), phase: 'countdown', attempt: 1, tick: 600, countdownEndTick: 780 });
      game.push({ ...lobby(), phase: 'playing', attempt: 1, tick: 800, countdownEndTick: 780 });
      game.push({ ...lobby(), phase: 'paused', attempt: 1, tick: 810, countdownEndTick: 780 });
      expect(sound.music).toEqual(['lobby', 'none', 'level', 'none']);
    });

    it('plays event sounds when the delayed drawing reaches them, and frame sounds as drawn', () => {
      const sound = fakeSound('on');
      const game = harness(lobby());
      mountWith(game, sound);
      game.emit('firewater.gem.collected', {
        element: 'water',
        gemIndex: 0,
        collected: 1,
        total: 2,
      });
      game.emit('firewater.player.died', { element: 'fire', cause: 'water', heartsLeft: 2 });
      expect(sound.played).toEqual([
        ['gemWater', RENDER_DELAY_MS],
        ['deathWater', RENDER_DELAY_MS],
      ]);
      game.push({ ...lobby(), phase: 'countdown', attempt: 1, tick: 600, countdownEndTick: 780 });
      clock.run(RENDER_DELAY_MS + 20);
      expect(sound.played.at(-1)).toEqual(['countdown', undefined]);
    });

    it('releases the sound and its gesture listeners on unmount', () => {
      const sound = fakeSound('blocked');
      const unmount = mountWith(harness(lobby()), sound);
      unmount();
      expect(sound.calls).toEqual(['destroy']);
      pointerDown();
      expect(sound.calls).toEqual(['destroy']);
      expect(musicButton()).toBeNull();
    });
  });
});
