import { describe, expect, it, vi } from 'vitest';

import { createSilentSoundBoard, createWebAudioSoundBoard } from './sound-board.js';
import { CUES } from './sound-cues.js';

/** Just enough of Web Audio to record what the board starts and when; every node and parameter accepts any call. */
class FakeAudioContext extends EventTarget {
  static last: FakeAudioContext | undefined;
  state: AudioContextState = 'suspended';
  currentTime = 0;
  readonly sampleRate = 8000;
  readonly destination = {};
  /** The kind of each source started, and the audio time it starts at. */
  readonly started: { kind: string; at: number }[] = [];
  closed = false;

  constructor() {
    super();
    FakeAudioContext.last = this;
  }

  private param() {
    return {
      value: 0,
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
      setTargetAtTime: vi.fn(),
    };
  }

  private node(kind: string) {
    return {
      kind,
      type: '',
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn((at: number = 0) => this.started.push({ kind, at })),
      stop: vi.fn(),
      gain: this.param(),
      frequency: this.param(),
      Q: this.param(),
      threshold: this.param(),
      ratio: this.param(),
      buffer: null as unknown,
      loop: false,
      onended: null as unknown,
    };
  }

  createGain = () => this.node('gain');
  createOscillator = () => this.node('oscillator');
  createBiquadFilter = () => this.node('filter');
  createBufferSource = () => this.node('noise');
  createDynamicsCompressor = () => this.node('compressor');
  createBuffer = (_channels: number, length: number) => {
    const data = new Float32Array(length);
    return { getChannelData: () => data };
  };

  private set(state: AudioContextState) {
    this.state = state;
    this.dispatchEvent(new Event('statechange'));
    return Promise.resolve();
  }
  resume = () => this.set('running');
  suspend = () => this.set('suspended');
  close = () => {
    this.closed = true;
    return this.set('closed');
  };
}

/** A window with `audio` as its AudioContext and a music timer the test runs by hand (`tick`). */
function windowWith(audio: unknown) {
  const timers = new Map<number, () => void>();
  let next = 1;
  const win = {
    AudioContext: audio,
    setInterval: (run: () => void) => {
      timers.set(next, run);
      next += 1;
      return next - 1;
    },
    clearInterval: (id: number) => {
      timers.delete(id);
    },
  } as unknown as Window & typeof globalThis;
  const tick = () => {
    for (const run of timers.values()) run();
  };
  return { win, timers, tick };
}

const flush = () => Promise.resolve();

async function enabledBoard() {
  const { win, timers, tick } = windowWith(FakeAudioContext);
  const board = createWebAudioSoundBoard(win);
  const ctx = FakeAudioContext.last as FakeAudioContext;
  board.enable('effects');
  await flush();
  return { board, ctx, timers, tick };
}

/** How many sources `act` starts. */
function startedBy(ctx: FakeAudioContext, act: () => void): number {
  const before = ctx.started.length;
  act();
  return ctx.started.length - before;
}

describe('sound board', () => {
  it('is silent and unavailable without Web Audio', () => {
    expect(createWebAudioSoundBoard(null).status('music')).toBe('unavailable');
    expect(createWebAudioSoundBoard(windowWith(undefined).win).status('effects')).toBe(
      'unavailable',
    );
    const silent = createSilentSoundBoard();
    expect(() => {
      silent.play('go', 80);
      silent.setMusic('level');
      silent.unlock();
      silent.destroy();
    }).not.toThrow();
  });

  it('is silent when the browser refuses to create the audio context', () => {
    const Refusing = function () {
      throw new Error('no audio');
    };
    expect(createWebAudioSoundBoard(windowWith(Refusing).win).status('music')).toBe('unavailable');
  });

  it('waits for a gesture, plays nothing meanwhile, then plays every cue', async () => {
    const { win } = windowWith(FakeAudioContext);
    const board = createWebAudioSoundBoard(win);
    const ctx = FakeAudioContext.last as FakeAudioContext;
    expect(board.status('music')).toBe('blocked');
    expect(board.status('effects')).toBe('blocked');
    board.play('go');
    expect(ctx.started).toEqual([]);

    const changes = vi.fn();
    board.onChange(changes);
    board.enable('effects');
    await flush();
    expect(board.status('effects')).toBe('on');
    expect(board.status('music')).toBe('on');
    expect(changes).toHaveBeenCalled();
    for (const cue of CUES) {
      ctx.currentTime += 1;
      expect(
        startedBy(ctx, () => {
          board.play(cue);
        }),
        cue,
      ).toBeGreaterThan(0);
    }
  });

  it('schedules a delayed cue that much later on the audio clock', async () => {
    const { board, ctx } = await enabledBoard();
    ctx.currentTime = 2;
    board.play('clockTick', 80);
    const first = Math.min(...ctx.started.map((source) => source.at));
    expect(first).toBeCloseTo(2.09, 5);
  });

  it('drops the same cue repeated at once', async () => {
    const { board, ctx } = await enabledBoard();
    const once = startedBy(ctx, () => {
      board.play('countdown');
    });
    expect(
      startedBy(ctx, () => {
        board.play('countdown');
      }),
    ).toBe(0);
    expect(
      startedBy(ctx, () => {
        board.play('go');
      }),
    ).toBeGreaterThan(0);
    ctx.currentTime += 0.5;
    expect(
      startedBy(ctx, () => {
        board.play('countdown');
      }),
    ).toBe(once);
  });

  it('plays the loop of the phase on a timer, starts a new one from its first bar, and stops on none', async () => {
    const { board, ctx, timers, tick } = await enabledBoard();
    /** Runs the timer every 25 ms of audio time for `seconds`. */
    const playFor = (seconds: number) => () => {
      for (let elapsed = 0; elapsed < seconds; elapsed += 0.025) {
        ctx.currentTime += 0.025;
        tick();
      }
    };
    expect(startedBy(ctx, playFor(0.5))).toBe(0);
    board.setMusic('lobby');
    expect(timers.size).toBe(1);
    // The first bar starts at once.
    expect(startedBy(ctx, tick)).toBeGreaterThan(0);
    // Scheduled ahead: nothing more until the audio clock moves on.
    expect(startedBy(ctx, tick)).toBe(0);
    expect(startedBy(ctx, playFor(0.5))).toBeGreaterThan(0);
    board.setMusic('lobby');
    board.setMusic('level');
    expect(timers.size).toBe(1);
    expect(startedBy(ctx, tick)).toBeGreaterThan(0);
    board.setMusic('none');
    expect(timers.size).toBe(0);
    expect(startedBy(ctx, playFor(0.5))).toBe(0);
  });

  it('turns the effects off and on while the music plays on', async () => {
    const { board, ctx, tick } = await enabledBoard();
    board.setMusic('level');
    board.mute('effects');
    await flush();
    expect(board.status('effects')).toBe('muted');
    expect(board.status('music')).toBe('on');
    expect(ctx.state).toBe('running');
    expect(
      startedBy(ctx, () => {
        board.play('go');
      }),
    ).toBe(0);
    ctx.currentTime += 1;
    expect(startedBy(ctx, tick)).toBeGreaterThan(0);
    board.enable('effects');
    await flush();
    expect(board.status('effects')).toBe('on');
    expect(
      startedBy(ctx, () => {
        board.play('go');
      }),
    ).toBeGreaterThan(0);
  });

  it('turns the music off and on while the effects play on', async () => {
    const { board, ctx, tick } = await enabledBoard();
    board.setMusic('lobby');
    board.mute('music');
    await flush();
    expect(board.status('music')).toBe('muted');
    expect(board.status('effects')).toBe('on');
    ctx.currentTime += 1;
    expect(startedBy(ctx, tick)).toBe(0);
    expect(
      startedBy(ctx, () => {
        board.play('go');
      }),
    ).toBeGreaterThan(0);
    board.enable('music');
    await flush();
    ctx.currentTime += 1;
    expect(startedBy(ctx, tick)).toBeGreaterThan(0);
  });

  it('rests the audio while both are off, and a gesture turns neither back on', async () => {
    const { board, ctx } = await enabledBoard();
    board.mute('music');
    board.mute('effects');
    await flush();
    expect(ctx.state).toBe('suspended');
    board.unlock();
    await flush();
    expect(ctx.state).toBe('suspended');
    expect(board.status('music')).toBe('muted');
    expect(board.status('effects')).toBe('muted');
    board.enable('music');
    await flush();
    expect(ctx.state).toBe('running');
    expect(board.status('music')).toBe('on');
    expect(board.status('effects')).toBe('muted');
  });

  it('lifts the browser block from a gesture, leaving a channel turned off off', async () => {
    const { win } = windowWith(FakeAudioContext);
    const board = createWebAudioSoundBoard(win);
    board.mute('music');
    expect(board.status('music')).toBe('muted');
    expect(board.status('effects')).toBe('blocked');
    board.unlock();
    await flush();
    expect(board.status('effects')).toBe('on');
    expect(board.status('music')).toBe('muted');
  });

  it('closes the audio context and stops the music on destroy, and ignores calls afterwards', async () => {
    const { board, ctx, timers } = await enabledBoard();
    board.setMusic('level');
    const changes = vi.fn();
    board.onChange(changes);
    board.destroy();
    await flush();
    expect(ctx.closed).toBe(true);
    expect(timers.size).toBe(0);
    board.play('go');
    board.enable('music');
    board.mute('effects');
    board.unlock();
    board.setMusic('lobby');
    expect(ctx.started).toEqual([]);
    expect(timers.size).toBe(0);
    expect(changes).not.toHaveBeenCalled();
  });
});
