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
import {
  BANDEJA_EVENTS,
  type BandejaPublicState,
  type LeaderboardEntryWire,
} from '../contracts.js';
import { BALL_R, BAR_MAX, BAR_MIN } from '../rules/physics.js';
import { mount } from './display.js';
import { mountBandejaDisplay } from './display-view.js';
import type { Renderer } from './renderer.js';
import { COLORS, type Scene, type Shape } from './scene.js';
import type { Cue, MusicMode, SoundBoard, SoundStatus } from './sound-board.js';

const JOIN: ExperienceUiJoin = { url: 'https://play.example/?code=ABC234', publicCode: 'ABC234' };
const ANA = { participantId: 'p-ana', nickname: 'Ana', online: true, ready: true };
const BIA = { participantId: 'p-bia', nickname: 'Bia', online: true, ready: false };

function entry(overrides: Partial<LeaderboardEntryWire> = {}): LeaderboardEntryWire {
  return {
    matchId: 1,
    pair: 1,
    left: 'Ana',
    right: 'Bia',
    panel: 'zigzag',
    score: 8,
    targetsScored: 8,
    targetsTotal: 8,
    completed: true,
    remainingMs: 31_200,
    ...overrides,
  };
}

function publicState(overrides: Partial<BandejaPublicState> = {}): BandejaPublicState {
  return {
    phase: 'lobby',
    matchId: 0,
    tick: 10,
    phaseEndTick: null,
    remainingMs: 90_000,
    panel: 'zigzag',
    seats: { left: ANA, right: BIA },
    bar: { left: BAR_MIN, right: BAR_MIN, atLimit: false },
    ball: null,
    lowerBar: false,
    lostCause: null,
    lostHole: null,
    target: 0,
    score: 0,
    elapsedTicks: 0,
    targetsTotal: 8,
    result: null,
    leaderboard: [],
    ...overrides,
  };
}

const PLAYING = publicState({
  phase: 'playing',
  matchId: 2,
  tick: 900,
  remainingMs: 61_000,
  seats: { left: { ...ANA, ready: false }, right: BIA },
  bar: { left: (BAR_MIN + BAR_MAX) / 2, right: BAR_MIN + 100, atLimit: false },
  ball: { x: 500, y: 400, graceEndTick: null },
  target: 2,
  score: 2,
});

function harness(
  state: BandejaPublicState | null,
  options: { locale?: Locale; join?: ExperienceUiJoin | null; configuration?: unknown } = {},
) {
  const locale = options.locale ?? 'en-GB';
  let snapshot: ExperienceUiSnapshot<BandejaPublicState> = {
    instanceStatus: 'RUNNING',
    connection: 'connected',
    participants: [],
    publicState: state,
    privateState: null,
  };
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(event: ExperienceEvent) => void>();
  const context: ExperienceUiContext<BandejaPublicState> = {
    role: 'display',
    experienceKey: 'vuoo.bandeja',
    locale,
    t: createTestTranslator(locale, catalogs),
    configuration: options.configuration ?? {},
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
    listeners,
    eventListeners,
    emit(type: string, payload: unknown) {
      eventListeners.forEach((listener) => {
        listener({ type, eventId: 'e-1', payload, sequence: 1 });
      });
    },
    update(next: BandejaPublicState) {
      snapshot = { ...snapshot, publicState: next };
      listeners.forEach((listener) => {
        listener();
      });
    },
  };
}

function fakeSound(initial: SoundStatus = 'blocked') {
  let status = initial;
  const calls: string[] = [];
  const played: Cue[] = [];
  const music: MusicMode[] = [];
  const listeners = new Set<() => void>();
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
    setMusic: (mode) => {
      if (music.at(-1) !== mode) music.push(mode);
    },
    destroy: () => calls.push('destroy'),
  };
  return { board, calls, played, music };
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

/** Every text of the scene, groups opened. */
function textsOf(shapes: readonly Shape[]): string[] {
  return shapes.flatMap((shape) =>
    shape.kind === 'text' ? [shape.text] : shape.kind === 'group' ? textsOf(shape.children) : [],
  );
}

const q = (testId: string) => document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
const visible = (node: HTMLElement | null) => node !== null && node.closest('[hidden]') === null;
const text = (testId: string) => q(testId)?.textContent ?? '';

describe('bandeja big screen', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('mounts through the entrypoint without a 2D canvas (happy-dom) and unmounts cleanly', () => {
    const game = harness(PLAYING);
    const unmount = mount(document.body, game.context);
    vi.advanceTimersByTime(100);
    expect(visible(q('bandeja-display'))).toBe(true);
    unmount();
    expect(document.body.children).toHaveLength(0);
    expect(game.listeners.size).toBe(0);
    expect(() => vi.advanceTimersByTime(100)).not.toThrow();
  });

  it('lobby: the seats with their status, the large QR Code, the hint and the empty leaderboard', () => {
    mount(document.body, harness(publicState()).context);
    expect(text('bandeja-pair')).toBe('Ana & Bia');
    expect(text('bandeja-seat-left')).toContain('Ana');
    expect(text('bandeja-seat-left')).toContain('Ready');
    expect(text('bandeja-seat-right')).toContain('Not ready yet');
    const join = q('bandeja-join');
    expect(visible(join)).toBe(true);
    expect(join?.querySelector('svg')).not.toBeNull();
    expect(join?.textContent).toContain('Code ABC234');
    expect(join?.querySelector('.bdj-url')?.textContent).toBe(JOIN.url);
    expect(q('bandeja-join-mini')?.querySelector('.bdj-url')?.textContent).toBe(JOIN.url);
    expect(visible(q('bandeja-join-mini'))).toBe(false);
    expect(text('bandeja-lobby-hint')).toBe('Press Ready on both phones');
    expect(text('bandeja-stage')).toBe('Stage 3 · Zigzag');
    expect(visible(q('bandeja-leaderboard'))).toBe(true);
    expect(text('bandeja-leaderboard')).toContain('No matches yet');
    expect(visible(q('bandeja-gauge-left'))).toBe(false);
  });

  it('lobby with a free end: invites the next player', () => {
    mount(document.body, harness(publicState({ seats: { left: ANA, right: null } })).context);
    expect(text('bandeja-pair')).toBe('Waiting for players');
    expect(text('bandeja-seat-right')).toContain('Right end free');
    expect(text('bandeja-seat-right')).toContain('Scan the QR Code to play');
    expect(text('bandeja-lobby-hint')).toBe('Two players: scan the QR Code with your phones');
  });

  it('lobby with both ready: waits for the host', () => {
    const seats = { left: ANA, right: { ...BIA, ready: true } };
    mount(document.body, harness(publicState({ seats })).context);
    expect(text('bandeja-lobby-hint')).toBe('Ready! Waiting for the host to start the match');
  });

  it('draws the stage the host picks, with its name; a custom room has no stages', () => {
    const view = fakeRenderer();
    const game = harness(publicState());
    mountBandejaDisplay(document.body, game.context, () => view.renderer);
    const numbers = () => textsOf(view.scenes.at(-1)?.shapes ?? []);
    vi.advanceTimersByTime(100);
    expect(numbers()).toContain('18');
    game.update(publicState({ panel: 'warmup', targetsTotal: 4 }));
    vi.advanceTimersByTime(100);
    expect(text('bandeja-stage')).toBe('Stage 1 · Warm-up');
    expect(numbers()).toContain('9');
    expect(numbers()).not.toContain('10');

    document.body.replaceChildren();
    const custom = {
      panelPreset: 'custom',
      panel: { holeRadius: 30, holes: [[500, 600]], targets: [0] },
    };
    mount(
      document.body,
      harness(publicState({ panel: 'custom' }), { configuration: custom }).context,
    );
    expect(visible(q('bandeja-stage'))).toBe(false);
  });

  it('countdown, then "Go!" in the first second of play', () => {
    const game = harness(
      publicState({ phase: 'countdown', matchId: 1, tick: 100, phaseEndTick: 220 }),
    );
    mount(document.body, game.context);
    expect(visible(q('bandeja-countdown'))).toBe(true);
    expect(text('bandeja-countdown')).toContain('Get ready');
    expect(text('bandeja-countdown')).toContain('2');
    expect(visible(q('bandeja-join-mini'))).toBe(true);
    expect(visible(q('bandeja-join'))).toBe(false);
    game.update(publicState({ phase: 'playing', matchId: 1, tick: 230, remainingMs: 89_500 }));
    expect(text('bandeja-countdown')).toBe('Go!');
    game.update(publicState({ phase: 'playing', matchId: 1, tick: 300, remainingMs: 88_000 }));
    expect(visible(q('bandeja-countdown'))).toBe(false);
  });

  it('playing: the score, the clock, the speed, the gauges and the panel scene', () => {
    const view = fakeRenderer();
    const game = harness(PLAYING, { configuration: { speed: 1.5 } });
    mountBandejaDisplay(document.body, game.context, () => view.renderer);
    vi.advanceTimersByTime(100);
    expect(text('bandeja-score')).toBe('2/8');
    expect(text('bandeja-clock')).toBe('1:01');
    expect(text('bandeja-speed')).toBe('Speed ×1.5');
    expect(visible(q('bandeja-leaderboard'))).toBe(false);
    expect(visible(q('bandeja-lobby-hint'))).toBe(false);
    const gauge = q('bandeja-gauge-left');
    expect(visible(gauge)).toBe(true);
    expect(gauge?.dataset.level).toBe('0.5');
    const scene = view.scenes.at(-1);
    const texts = scene ? textsOf(scene.shapes) : [];
    // The third target of the zigzag panel is hole 8 (index 7): labelled "Target", numbered like every hole.
    expect(texts).toContain('Target');
    expect(texts).toContain('8');
    expect(texts).toContain('18');
    expect(view.calls).toContain('mount');
  });

  it('turns the clock red in the last ten seconds and asks to lower the bar, naming the trap', () => {
    const game = harness({
      ...PLAYING,
      remainingMs: 9_000,
      lowerBar: true,
      lostCause: 'hole',
      lostHole: 4,
      ball: null,
    });
    mountBandejaDisplay(document.body, game.context, () => fakeRenderer().renderer);
    expect(q('bandeja-clock')?.dataset.low).toBe('true');
    expect(visible(q('bandeja-lower'))).toBe(true);
    expect(text('bandeja-lower')).toBe('Hole 5 was not the target! Lower the bar');
    game.update({ ...PLAYING, lowerBar: true, lostHole: null, ball: null });
    expect(text('bandeja-lower')).toBe('The ball fell off the end! Lower the bar');
  });

  it('paused: greys the panel and names who is missing, then counts down to resume', () => {
    const game = harness({
      ...PLAYING,
      phase: 'paused',
      seats: { left: ANA, right: { ...BIA, online: false } },
    });
    mount(document.body, game.context);
    expect(visible(q('bandeja-waiting'))).toBe(true);
    expect(text('bandeja-waiting')).toContain('Waiting for Bia');
    expect(q('bandeja-waiting')?.querySelector('svg.bdj-clock')).not.toBeNull();
    expect(text('bandeja-seat-right')).toContain('Offline');
    expect(q('bandeja-seat-right')?.dataset.state).toBe('offline');
    game.update({ ...PLAYING, phase: 'paused', tick: 1000, phaseEndTick: 1150 });
    expect(visible(q('bandeja-waiting'))).toBe(false);
    expect(visible(q('bandeja-countdown'))).toBe(true);
    expect(text('bandeja-countdown')).toContain('3');
  });

  it('results: the outcome on the panel and the leaderboard with this match highlighted', () => {
    const result = {
      matchId: 2,
      score: 8,
      targetsScored: 8,
      bombs: 0,
      targetsTotal: 8,
      completed: true,
      remainingMs: 31_200,
      lastScoreMs: 58_800,
    };
    const game = harness(
      publicState({
        phase: 'results',
        matchId: 2,
        tick: 2000,
        phaseEndTick: 2600,
        score: 8,
        result,
        leaderboard: [
          entry({ matchId: 2 }),
          entry({
            matchId: 1,
            pair: 2,
            left: '',
            right: '',
            score: 3,
            completed: false,
            remainingMs: null,
          }),
        ],
      }),
    );
    mount(document.body, game.context);
    expect(visible(q('bandeja-result'))).toBe(true);
    expect(text('bandeja-result')).toContain('Panel complete!');
    expect(text('bandeja-result')).toContain('8 of 8 targets');
    expect(text('bandeja-result')).toContain('0:32 left on the clock');
    expect(text('bandeja-result')).toContain('Back to the lobby in 10 seconds');
    const rows = [...document.querySelectorAll('[data-testid="bandeja-leaderboard"] tbody tr')];
    expect(rows.map((row) => row.textContent)).toEqual(['13Ana & Bia8/80:32', '23Pair 23/8–']);
    expect(rows.map((row) => (row as HTMLElement).dataset.current)).toEqual(['true', 'false']);
  });

  it('time up: no time left to show', () => {
    const result = {
      matchId: 2,
      score: 1,
      targetsScored: 1,
      bombs: 0,
      targetsTotal: 8,
      completed: false,
      remainingMs: null,
      lastScoreMs: 40_000,
    };
    mount(
      document.body,
      harness(publicState({ phase: 'results', matchId: 2, phaseEndTick: 70, result })).context,
    );
    expect(text('bandeja-result')).toContain("Time's up");
    expect(text('bandeja-result')).toContain('1 of 8 target');
    expect(text('bandeja-result')).toContain('Back to the lobby in 1 second');
    expect(text('bandeja-result')).not.toContain('left on the clock');
  });

  describe('effects and sound', () => {
    const mountWith = (game: ReturnType<typeof harness>, sound: ReturnType<typeof fakeSound>) => {
      const view = fakeRenderer();
      const unmount = mountBandejaDisplay(
        document.body,
        game.context,
        () => view.renderer,
        () => sound.board,
      );
      return { view, unmount };
    };
    /** The shapes of the last scene drawn. */
    const lastScene = (view: ReturnType<typeof fakeRenderer>) => view.scenes.at(-1)?.shapes ?? [];

    it('a point pops "+1" on the scored hole and plays the score sound', () => {
      const sound = fakeSound('on');
      const game = harness(PLAYING);
      const { view } = mountWith(game, sound);
      game.emit(BANDEJA_EVENTS.targetScored, { matchId: 2, target: 2, hole: 8, elapsedMs: 9000 });
      expect(sound.played).toEqual(['score']);
      vi.advanceTimersByTime(200);
      expect(textsOf(lastScene(view))).toContain('+1');
      vi.advanceTimersByTime(2000);
      expect(textsOf(lastScene(view))).not.toContain('+1');
    });

    it('a ball lost in a trap falls into it and plays the loss sound; a bad payload is ignored', () => {
      const sound = fakeSound('on');
      const game = harness(PLAYING);
      const { view } = mountWith(game, sound);
      game.emit(BANDEJA_EVENTS.ballLost, { matchId: 2, cause: 'nope' });
      expect(sound.played).toEqual([]);
      game.update({
        ...PLAYING,
        tick: 902,
        ball: null,
        lowerBar: true,
        lostCause: 'hole',
        lostHole: 4,
      });
      game.emit(BANDEJA_EVENTS.ballLost, {
        matchId: 2,
        cause: 'hole',
        hole: 4,
        penalty: 0,
        elapsedMs: 9000,
      });
      expect(sound.played).toEqual(['lost']);
      // The ball shrinks into the trap, then is gone until a new one appears.
      const balls = (shapes: readonly Shape[]): number[] =>
        shapes.flatMap((shape) =>
          shape.kind === 'group'
            ? balls(shape.children)
            : shape.kind === 'circle' && shape.fill === COLORS.ball
              ? [shape.r]
              : [],
        );
      vi.advanceTimersByTime(400);
      const [radius] = balls(lastScene(view));
      expect(radius).toBeLessThan(BALL_R / 1.5);
      vi.advanceTimersByTime(400);
      expect(balls(lastScene(view))).toEqual([]);
    });

    it('a bomb goes off with its own sound, says so, and pops the point it took', () => {
      const sound = fakeSound('on');
      const game = harness(PLAYING, { configuration: { panelPreset: 'zigzag', obstacles: true } });
      const { view } = mountWith(game, sound);
      game.update({
        ...PLAYING,
        tick: 902,
        ball: null,
        lowerBar: true,
        lostCause: 'bomb',
        lostHole: 0,
        score: 1,
      });
      game.emit(BANDEJA_EVENTS.ballLost, {
        matchId: 2,
        cause: 'bomb',
        hole: 0,
        penalty: 1,
        elapsedMs: 9000,
      });
      expect(sound.played).toEqual(['bomb']);
      expect(text('bandeja-lower')).toBe('Boom! A bomb took the ball. Lower the bar');
      vi.advanceTimersByTime(200);
      expect(textsOf(lastScene(view))).toContain('−1');
    });

    it('beeps 3, 2, 1 and "Go!", plays the music of the phase and a fanfare for a completed panel', () => {
      const sound = fakeSound('on');
      const game = harness(publicState());
      mountWith(game, sound);
      expect(sound.music).toEqual(['lobby']);
      const counting = { phase: 'countdown' as const, matchId: 1, phaseEndTick: 280 };
      game.update(publicState({ ...counting, tick: 100 }));
      game.update(publicState({ ...counting, tick: 110 }));
      game.update(publicState({ ...counting, tick: 170 }));
      game.update(publicState({ ...counting, tick: 230 }));
      game.update(publicState({ phase: 'playing', matchId: 1, tick: 280 }));
      expect(sound.played).toEqual(['countdown', 'countdown', 'countdown', 'go']);
      expect(sound.music).toEqual(['lobby', 'none', 'match']);
      game.emit(BANDEJA_EVENTS.matchFinished, {
        matchId: 1,
        score: 8,
        targetsScored: 8,
        bombs: 0,
        targetsTotal: 8,
        completed: true,
        remainingMs: 30_000,
        lastScoreMs: 60_000,
      });
      game.emit(BANDEJA_EVENTS.matchFinished, {
        matchId: 2,
        score: 3,
        targetsScored: 3,
        bombs: 0,
        targetsTotal: 8,
        completed: false,
        remainingMs: null,
        lastScoreMs: 60_000,
      });
      expect(sound.played.at(-1)).toBe('complete');
      expect(sound.played.filter((cue) => cue === 'complete')).toHaveLength(1);
    });

    it('offers to turn the sound on while the browser blocks it, then toggles it', () => {
      const sound = fakeSound('blocked');
      mountWith(harness(PLAYING), sound);
      const button = q('bandeja-sound');
      expect(visible(button)).toBe(true);
      expect(button?.textContent).toContain('Click to turn the sound on');
      button?.click();
      expect(sound.calls).toEqual(['enable']);
      expect(button?.getAttribute('aria-label')).toBe('Turn the sound off');
      button?.click();
      expect(sound.calls).toEqual(['enable', 'mute']);
      // A gesture elsewhere lifts a block, but never undoes a mute.
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      expect(sound.calls).toEqual(['enable', 'mute']);
    });

    it('hides the button without Web Audio and releases everything on unmount', () => {
      const silent = fakeSound('unavailable');
      const game = harness(PLAYING);
      const { unmount } = mountWith(game, silent);
      expect(visible(q('bandeja-sound'))).toBe(false);
      unmount();
      expect(silent.calls).toEqual(['destroy']);
      expect(game.eventListeners.size).toBe(0);
    });
  });

  it('works without a join link', () => {
    mount(document.body, harness(publicState(), { join: null }).context);
    expect(visible(q('bandeja-join'))).toBe(false);
    expect(visible(q('bandeja-join-mini'))).toBe(false);
  });

  it('ignores a state it cannot read', () => {
    const game = harness(null);
    expect(() => mount(document.body, game.context)).not.toThrow();
    game.update({ nope: true } as unknown as BandejaPublicState);
    vi.advanceTimersByTime(100);
    expect(visible(q('bandeja-result'))).toBe(false);
  });

  it('speaks pt-BR', () => {
    mount(
      document.body,
      harness(PLAYING, { locale: 'pt-BR', configuration: { speed: 1.5 } }).context,
    );
    const pt = catalogs['pt-BR'];
    expect(document.body.textContent).toContain(pt['bandeja.display.scoreLabel']);
    expect(text('bandeja-speed')).toContain('1,5');
  });
});
