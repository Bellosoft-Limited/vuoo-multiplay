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
import type { CarWire, SuperautoramaPublicState } from '../contracts.js';
import { buildTrack } from '../rules/track.js';
import { TRACK_PRESETS } from '../rules/tracks/index.js';
import { mount } from './display.js';
import { mountSuperautoramaDisplay } from './display-view.js';
import type { Renderer } from './renderer.js';
import { COLORS, type Scene } from './scene.js';
import type { SoundBoard, SoundStatus } from './sound-board.js';
import type { Cue, EngineVoice, MusicMode } from './sound-cues.js';

const JOIN: ExperienceUiJoin = { url: 'https://play.example/?code=ABC234', publicCode: 'ABC234' };

function car(overrides: Partial<CarWire>): CarWire {
  return {
    lane: 0,
    participantId: 'p-ana',
    s: 0,
    v: 0,
    lap: 0,
    position: 1,
    status: 'run',
    warn: false,
    penaltyTicks: 0,
    throttle: 0,
    powerUp: null,
    shieldTicks: 0,
    boostTicks: 0,
    outTick: null,
    ...overrides,
  };
}

function publicState(overrides: Partial<SuperautoramaPublicState> = {}): SuperautoramaPublicState {
  return {
    phase: 'lobby',
    raceId: 0,
    tick: 10,
    goTick: null,
    graceEndTick: null,
    resultsEndTick: null,
    laps: 3,
    seats: [
      { participantId: 'p-ana', nickname: 'Ana', lane: 0, online: true },
      { participantId: 'p-bia', nickname: 'Bia', lane: 1, online: false },
    ],
    waiting: [{ participantId: 'p-cai', nickname: 'Cai' }],
    cars: [],
    bananas: [],
    results: null,
    bestLaps: [{ participantId: 'p-ana', nickname: 'Ana', lane: 0, lapMs: 9876 }],
    cup: null,
    ...overrides,
  };
}

const RACING = publicState({
  phase: 'racing',
  raceId: 1,
  tick: 600,
  goTick: 180,
  cars: [
    car({ lane: 1, participantId: 'p-bia', position: 1, lap: 1, s: 4000 }),
    car({ lane: 0, participantId: 'p-ana', position: 2, lap: 0, status: 'off', penaltyTicks: 30 }),
  ],
});

function harness(
  state: SuperautoramaPublicState,
  options: { locale?: Locale; join?: ExperienceUiJoin | null; configuration?: unknown } = {},
) {
  const locale = options.locale ?? 'en-GB';
  let snapshot: ExperienceUiSnapshot<SuperautoramaPublicState> = {
    instanceStatus: 'RUNNING',
    connection: 'connected',
    participants: [],
    publicState: state,
    privateState: null,
  };
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(event: ExperienceEvent) => void>();
  const context: ExperienceUiContext<SuperautoramaPublicState> = {
    role: 'display',
    experienceKey: 'vuoo.superautorama',
    locale,
    t: createTestTranslator(locale, catalogs),
    configuration: options.configuration ?? { lanes: 3 },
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
  return {
    context,
    emit(type: string, payload: unknown) {
      eventListeners.forEach((listener) => {
        listener({ type, eventId: 'e', payload });
      });
    },
    eventListenerCount: () => eventListeners.size,
    update(next: SuperautoramaPublicState) {
      snapshot = { ...snapshot, publicState: next };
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

function fakeSound(initial: SoundStatus = 'blocked') {
  let status = initial;
  const listeners = new Set<() => void>();
  const played: Cue[] = [];
  const music: MusicMode[] = [];
  const engines: (readonly EngineVoice[])[] = [];
  const calls: string[] = [];
  const set = (next: SoundStatus) => {
    status = next;
    listeners.forEach((listener) => {
      listener();
    });
  };
  const board: SoundBoard = {
    status: () => status,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    enable: () => {
      calls.push('enable');
      set('on');
    },
    mute: () => {
      calls.push('mute');
      set('muted');
    },
    play: (cue) => played.push(cue),
    setEngines: (voices) => engines.push(voices),
    setMusic: (mode) => {
      if (music.at(-1) !== mode) music.push(mode);
    },
    destroy: () => calls.push('destroy'),
  };
  return { board, played, music, engines, calls };
}

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const visible = (node: HTMLElement | null) => node !== null && node.closest('[hidden]') === null;

describe('display', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('mounts through the entrypoint without a 2D canvas (happy-dom) and unmounts cleanly', () => {
    const game = harness(RACING);
    const unmount = mount(document.body, game.context);
    vi.advanceTimersByTime(100);
    expect(visible(q('superautorama-display'))).toBe(true);
    unmount();
    expect(document.body.children).toHaveLength(0);
    expect(() => vi.advanceTimersByTime(100)).not.toThrow();
  });

  it('lobby: the phase, the lanes with their players, the waiting list, best laps and the big QR Code', () => {
    mount(document.body, harness(publicState()).context);
    expect(q('superautorama-phase')?.dataset.phase).toBe('lobby');
    const lanes = [...(q('superautorama-lanes')?.querySelectorAll('li') ?? [])].map(
      (item) => item.textContent,
    );
    expect(lanes).toEqual(['Lane 1 · OrangeAna', 'Lane 2 · BlueBia', 'Lane 3 · YellowFree']);
    expect(document.body.textContent).toContain('2 cars on the grid');
    expect(document.body.textContent).toContain('1 waiting for a lane');
    expect(document.body.textContent).toContain('Cai');
    expect(document.body.textContent).toContain('9.876 s');
    const big = q('superautorama-join');
    expect(visible(big)).toBe(true);
    expect(big?.querySelector('svg')).not.toBeNull();
    expect(big?.textContent).toContain('Room code: ABC\u00a0234');
    expect(visible(q('superautorama-join-mini'))).toBe(false);
  });

  it('lobby: the cup standings and best laps stand in their own column beside the lanes, so they fit the screen', () => {
    mount(document.body, harness(publicState()).context);
    const column = (testid: string) => q(testid)?.parentElement;
    expect(column('superautorama-best-laps')).toBe(column('superautorama-cup-standings'));
    expect(column('superautorama-best-laps')).not.toBe(column('superautorama-lanes'));
    expect(column('superautorama-lanes')?.parentElement).toBe(
      column('superautorama-best-laps')?.parentElement,
    );
  });

  it('racing: the standings tower, the lap counter and the small QR Code', () => {
    const game = harness(publicState());
    mount(document.body, game.context);
    game.update(RACING);
    expect(q('superautorama-phase')?.dataset.phase).toBe('racing');
    expect(q('superautorama-phase')?.textContent).toBe('Lap 2/3');
    const rows = [...document.querySelectorAll<HTMLElement>('.sa-tower li')];
    expect(rows.map((row) => row.textContent)).toEqual(['1BiaLap 2', '2AnaOff!']);
    expect(rows[1]?.dataset.status).toBe('off');
    expect(visible(q('superautorama-join'))).toBe(false);
    expect(visible(q('superautorama-join-mini'))).toBe(true);
  });

  it('shows the power-up each car holds in the tower, named in the room locale', () => {
    const state = {
      ...RACING,
      cars: [
        car({ lane: 1, participantId: 'p-bia', position: 1, lap: 1, powerUp: 'banana' as const }),
        car({ lane: 0, participantId: 'p-ana', position: 2, lap: 1 }),
      ],
    };
    mount(document.body, harness(state, { locale: 'pt-BR' }).context);
    const held = [...document.querySelectorAll<HTMLElement>('.sa-tower .sa-held')];
    expect(held.map((node) => node.dataset.powerUp ?? null)).toEqual(['banana', null]);
    expect(held[0]?.getAttribute('aria-label')).toBe('Tem: Banana');
    expect(held[1]?.textContent).toBe('');
  });

  it('shows the colour name for a car whose player left (no nickname)', () => {
    mount(
      document.body,
      harness({
        ...RACING,
        cars: [car({ lane: 2, participantId: '', position: 1, status: 'dnf' })],
      }).context,
    );
    expect(document.querySelector('.sa-tower li')?.textContent).toBe('1YellowOut');
  });

  it('results: the overlay with times, DNF and the way back to the lobby', () => {
    const game = harness(
      publicState({
        phase: 'results',
        raceId: 1,
        tick: 1000,
        resultsEndTick: 1300,
        results: [
          {
            participantId: 'p-bia',
            nickname: 'Bia',
            lane: 1,
            position: 1,
            raceMs: 61_000,
            bestLapMs: 19_500,
            points: null,
            outLap: null,
          },
          {
            participantId: '',
            nickname: '',
            lane: 0,
            position: 2,
            raceMs: null,
            bestLapMs: null,
            points: null,
            outLap: null,
          },
        ],
      }),
    );
    mount(document.body, game.context);
    const results = q('superautorama-results');
    expect(visible(results)).toBe(true);
    const rows = [...(results?.querySelectorAll('tbody tr') ?? [])].map((row) => row.textContent);
    expect(rows).toEqual(['1Bia1:01.00019.500 s', '2OrangeDid not finish—']);
    expect(results?.textContent).toContain('Back to the lobby in 5 seconds');
  });

  describe('elimination', () => {
    const ELIMINATION = { lanes: 3, mode: 'elimination' };
    const racing = (tick: number) =>
      publicState({
        phase: 'racing',
        raceId: 1,
        tick,
        goTick: 180,
        laps: 2,
        cars: [
          car({ lane: 0, participantId: 'p-ana', position: 1, lap: 1 }),
          car({ lane: 1, participantId: 'p-bia', position: 2, lap: 1 }),
          car({
            lane: 2,
            participantId: 'p-cai',
            position: 3,
            lap: 0,
            status: 'out',
            outTick: 900,
          }),
        ],
        seats: [
          { participantId: 'p-ana', nickname: 'Ana', lane: 0, online: true },
          { participantId: 'p-bia', nickname: 'Bia', lane: 1, online: true },
          { participantId: 'p-cai', nickname: 'Cai', lane: 2, online: true },
        ],
      });

    it('names the mode in the lobby', () => {
      mount(document.body, harness(publicState(), { configuration: ELIMINATION }).context);
      expect(q('superautorama-phase')?.textContent).toBe('Elimination race: waiting for the start');
    });

    it('counts the cars left, marks the one out and names it for a moment', () => {
      const game = harness(racing(950), { configuration: ELIMINATION });
      mount(document.body, game.context);
      expect(q('superautorama-phase')?.textContent).toBe('Lap 2/2 · 2 cars left');
      const rows = [...document.querySelectorAll<HTMLElement>('.sa-tower li')];
      expect(rows.map((row) => row.textContent)).toEqual([
        '1AnaLap 2',
        '2BiaLap 2',
        '3CaiEliminated',
      ]);
      expect(rows[2]?.dataset.status).toBe('out');
      const banner = document.querySelector<HTMLElement>('.sa-banner');
      expect(visible(banner)).toBe(true);
      expect(banner?.textContent).toBe('Cai is out!');

      game.update(racing(900 + 3 * 60));
      expect(visible(document.querySelector<HTMLElement>('.sa-banner'))).toBe(false);
    });

    it('results: the lap each car went out on', () => {
      const row = (participantId: string, nickname: string, lane: number, position: number) => ({
        participantId,
        nickname,
        lane,
        position,
        raceMs: position === 1 ? 40_000 : null,
        bestLapMs: 19_000,
        points: null,
        outLap: position === 1 ? null : 4 - position,
      });
      mount(
        document.body,
        harness(
          publicState({
            phase: 'results',
            raceId: 1,
            tick: 1000,
            resultsEndTick: 1300,
            results: [
              row('p-ana', 'Ana', 0, 1),
              row('p-bia', 'Bia', 1, 2),
              row('p-cai', 'Cai', 2, 3),
            ],
          }),
          { configuration: ELIMINATION },
        ).context,
      );
      const rows = [...document.querySelectorAll('[data-testid="superautorama-results"] tbody tr')];
      expect(rows.map((tr) => tr.textContent)).toEqual([
        '1Ana40.000 s19.000 s',
        '2BiaOut on lap 219.000 s',
        '3CaiOut on lap 119.000 s',
      ]);
    });
  });

  describe('cup', () => {
    const CUP_CONFIGURATION = {
      lanes: 3,
      trackPreset: 'cup',
      cup: {
        rounds: [
          { preset: 'rectangle' },
          {
            name: 'Ellipse',
            points: Array.from({ length: 16 }, (_, i) => {
              const angle = (i / 16) * 2 * Math.PI;
              return [
                Math.round(800 + 600 * Math.cos(angle)),
                Math.round(450 + 300 * Math.sin(angle)),
              ];
            }),
          },
        ],
      },
    };
    const standings = [
      {
        participantId: 'p-bia',
        nickname: 'Bia',
        lane: 1,
        position: 1,
        points: 10,
        rounds: [10],
      },
      { participantId: '', nickname: '', lane: 0, position: 2, points: 8, rounds: [8] },
    ];
    const cup = {
      cupId: 1,
      round: 1,
      rounds: 2,
      done: 1,
      standings,
      podiumEndTick: null,
    };

    it('lobby: the round with its track and the cup standings', () => {
      const game = harness(publicState({ cup }), { configuration: CUP_CONFIGURATION });
      mount(document.body, game.context);
      expect(q('superautorama-round')?.textContent).toBe('Round 2 of 2: Ellipse');
      const lines = [...(q('superautorama-cup-standings')?.querySelectorAll('li') ?? [])].map(
        (line) => line.textContent,
      );
      expect(lines).toEqual(['1Bia10 pts', '2Orange8 pts']);
    });

    it('results: the points of the round, then the podium is announced after the last one', () => {
      const game = harness(
        publicState({
          phase: 'results',
          raceId: 2,
          tick: 1000,
          resultsEndTick: 1300,
          cup: { ...cup, done: 2 },
          results: [
            {
              participantId: 'p-bia',
              nickname: 'Bia',
              lane: 1,
              position: 1,
              raceMs: 61_000,
              bestLapMs: 19_500,
              points: 10,
              outLap: null,
            },
          ],
        }),
        { configuration: CUP_CONFIGURATION },
      );
      mount(document.body, game.context);
      const results = q('superautorama-results');
      expect(results?.querySelector('h1')?.textContent).toBe('Round 2 of 2: results');
      expect(results?.querySelector('thead')?.textContent).toContain('Points');
      expect(results?.querySelector('tbody tr')?.textContent).toBe('1Bia1:01.00019.500 s10 pts');
      expect(results?.textContent).toContain('Cup results in 5 seconds');
    });

    it('podium: every round, the total and the new cup countdown', () => {
      const game = harness(
        publicState({
          phase: 'podium',
          tick: 1000,
          cup: { ...cup, round: 0, rounds: 3, podiumEndTick: 1600 },
        }),
        {
          configuration: {
            ...CUP_CONFIGURATION,
            cup: { rounds: [...CUP_CONFIGURATION.cup.rounds, { preset: 'rectangle' }] },
          },
        },
      );
      mount(document.body, game.context);
      const podium = q('superautorama-podium');
      expect(visible(podium)).toBe(true);
      expect(visible(q('superautorama-round'))).toBe(false);
      expect(podium?.textContent).toContain('Ended after 1 of 3 rounds');
      expect(podium?.querySelector('thead')?.textContent).toBe('Pos.DriverR1Total');
      expect(
        [...(podium?.querySelectorAll('tbody tr') ?? [])].map((row) => row.textContent),
      ).toEqual(['1Bia1010 pts', '2Orange88 pts']);
      expect(podium?.textContent).toContain('New cup in 10 seconds');
    });
  });

  it('shows no QR Code when the room has no public code', () => {
    const game = harness(publicState(), { join: null });
    mount(document.body, game.context);
    expect(visible(q('superautorama-join'))).toBe(false);
    game.update(RACING);
    expect(visible(q('superautorama-join-mini'))).toBe(false);
  });

  it('renders in the room locale', () => {
    mount(document.body, harness(publicState(), { locale: 'pt-BR' }).context);
    const pt = catalogs['pt-BR'];
    expect(q('superautorama-phase')?.textContent).toBe(pt['superautorama.display.phase.lobby']);
    expect(document.body.textContent).toContain(
      pt['superautorama.display.laneName']
        .replace('{number}', '1')
        .replace('{color}', pt['superautorama.color.orange']),
    );
  });

  it('hands the renderer scenes with the cars of the race, and destroys it on unmount', () => {
    const fake = fakeRenderer();
    const game = harness(RACING);
    const unmount = mountSuperautoramaDisplay(document.body, game.context, () => fake.renderer);
    vi.advanceTimersByTime(50);
    const scene = fake.scenes.at(-1);
    const cars = scene?.layers.find((layer) => layer.name === 'cars');
    expect(cars?.shapes.length).toBeGreaterThan(0);
    unmount();
    expect(fake.calls).toEqual(['mount', 'destroy']);
  });

  it('moves the track clear of the race cards, and keeps it there between races', () => {
    const fake = fakeRenderer();
    const game = harness(publicState());
    mountSuperautoramaDisplay(document.body, game.context, () => fake.renderer);
    const rect = (x: number, y: number, width: number, height: number) => () =>
      ({ x, y, left: x, top: y, width, height, right: x + width, bottom: y + height }) as DOMRect;
    const root = q('superautorama-display');
    const tower = document.querySelector<HTMLElement>('.sa-tower');
    if (!root || !tower) throw new Error('no display');
    root.getBoundingClientRect = rect(0, 0, 1920, 1080);
    // A tower over the whole left half of the screen.
    tower.getBoundingClientRect = rect(0, 0, 960, 1080);
    const view = () => fake.scenes.at(-1)?.view;
    vi.advanceTimersByTime(50);
    // The lobby before any race: the whole track at full size (1.2 CSS px per virtual px), grass to the edges.
    expect(view()?.width).toBeCloseTo(1920 / 1.2);
    expect(fake.scenes.at(-1)?.background).toBe(COLORS.grass);
    game.update(RACING);
    vi.advanceTimersByTime(50);
    const racing = view();
    if (!racing) throw new Error('no view');
    // Smaller, with all the asphalt in the right half of the screen.
    const scale = 1920 / racing.width;
    expect(scale).toBeLessThan(1.2);
    const track = buildTrack(TRACK_PRESETS.classic, 3);
    const left = Math.min(...track.samples.map((p) => (p.x - racing.x - track.halfWidth) * scale));
    expect(left).toBeGreaterThanOrEqual(960);
    game.update({ ...RACING, phase: 'results' });
    vi.advanceTimersByTime(50);
    expect(view()).toEqual(racing);
  });

  it('parks the seated players on the grid in the lobby', () => {
    const fake = fakeRenderer();
    mountSuperautoramaDisplay(document.body, harness(publicState()).context, () => fake.renderer);
    vi.advanceTimersByTime(50);
    const cars = fake.scenes.at(-1)?.layers.find((layer) => layer.name === 'cars');
    // Two seats, one car each (its shadow is part of the body).
    expect(cars?.shapes).toHaveLength(2);
  });

  describe('sound', () => {
    const mountWith = (game: ReturnType<typeof harness>, sound: ReturnType<typeof fakeSound>) =>
      mountSuperautoramaDisplay(
        document.body,
        game.context,
        () => fakeRenderer().renderer,
        () => sound.board,
      );

    it('has no button when the browser has no Web Audio', () => {
      mount(document.body, harness(publicState()).context);
      expect(visible(q('superautorama-sound'))).toBe(false);
    });

    it('asks for a click while blocked, turns on from any gesture, and mutes only from its button', () => {
      const sound = fakeSound('blocked');
      mountWith(harness(publicState()), sound);
      const button = q('superautorama-sound');
      expect(visible(button)).toBe(true);
      expect(button?.textContent).toContain('Click to turn the sound on');

      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      expect(sound.calls).toEqual(['enable']);
      expect(button?.getAttribute('aria-label')).toBe('Turn the sound off');
      expect(button?.getAttribute('aria-pressed')).toBe('true');

      // A click elsewhere never turns the sound off; the button does, and turns it back on.
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      button?.click();
      expect(sound.calls).toEqual(['enable', 'mute']);
      expect(button?.getAttribute('aria-label')).toBe('Turn the sound on');
      document.body.dispatchEvent(new Event('keydown', { bubbles: true }));
      expect(sound.calls).toEqual(['enable', 'mute']);
      button?.click();
      expect(sound.calls).toEqual(['enable', 'mute', 'enable']);
    });

    it('a click on the button while blocked turns the sound on, not off', () => {
      const sound = fakeSound('blocked');
      mountWith(harness(publicState()), sound);
      const button = q('superautorama-sound');
      button?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      button?.click();
      expect(sound.calls).toEqual(['enable']);
    });

    it('labels the button in the room locale', () => {
      mountWith(harness(publicState(), { locale: 'pt-BR' }), fakeSound('blocked'));
      expect(q('superautorama-sound')?.textContent).toContain(
        catalogs['pt-BR']['superautorama.display.soundBlocked'],
      );
    });

    it('plays the game events and changes the music with the phase', () => {
      const sound = fakeSound('on');
      const game = harness(publicState({ laps: 3 }));
      mountWith(game, sound);
      expect(sound.music).toEqual(['lobby']);
      game.update({ ...RACING, laps: 3 });
      expect(sound.music).toEqual(['lobby', 'race']);

      game.emit('superautorama.lap.completed', {
        raceId: 1,
        participantId: 'p-bia',
        lane: 1,
        lap: 2,
        lapMs: 9000,
      });
      game.emit('superautorama.car.deslotted', {
        raceId: 1,
        participantId: 'p-ana',
        lane: 0,
        lap: 0,
        s: 12,
        cause: 'curve',
      });
      game.emit('superautorama.race.finished', { raceId: 1, results: [] });
      expect(sound.played).toEqual(['finalLap', 'deslot', 'raceEnd']);
      game.update({ ...RACING, phase: 'results', laps: 3 });
      expect(sound.music.at(-1)).toBe('none');
    });

    it('beeps with the countdown lights and runs the motors of the cars still in the race', () => {
      const sound = fakeSound('on');
      const game = harness(
        publicState({ phase: 'countdown', raceId: 1, tick: 100, goTick: 400, cars: RACING.cars }),
      );
      mountWith(game, sound);
      vi.advanceTimersByTime(50);
      expect(sound.played).toEqual([]);

      game.update(
        publicState({ phase: 'countdown', raceId: 1, tick: 340, goTick: 400, cars: RACING.cars }),
      );
      vi.advanceTimersByTime(50);
      expect(sound.played).toEqual(['countdown']);

      game.update(
        publicState({ phase: 'racing', raceId: 1, tick: 410, goTick: 400, cars: RACING.cars }),
      );
      vi.advanceTimersByTime(50);
      expect(sound.played).toEqual(['countdown', 'go']);
      // Lane 0 is off the slot: only lane 1 is heard.
      expect(sound.engines.at(-1)?.map((voice) => voice.lane)).toEqual([1]);
    });

    it('releases the sound and the event listener on unmount', () => {
      const sound = fakeSound('blocked');
      const game = harness(publicState());
      const unmount = mountWith(game, sound);
      expect(game.eventListenerCount()).toBe(1);
      unmount();
      expect(game.eventListenerCount()).toBe(0);
      expect(sound.calls).toEqual(['destroy']);
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      expect(sound.calls).toEqual(['destroy']);
    });
  });
});
