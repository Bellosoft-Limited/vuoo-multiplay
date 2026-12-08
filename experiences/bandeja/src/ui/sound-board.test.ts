import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createSilentSoundBoard, createWebAudioSoundBoard, type Cue } from './sound-board.js';

/** Just enough of Web Audio to record what the board starts; every node and parameter accepts any call. */
class FakeAudioContext extends EventTarget {
  static last: FakeAudioContext | undefined;
  state: AudioContextState = 'suspended';
  currentTime = 0;
  readonly sampleRate = 8000;
  readonly destination = {};
  readonly started: string[] = [];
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
      start: vi.fn(() => this.started.push(kind)),
      stop: vi.fn(),
      gain: this.param(),
      frequency: this.param(),
      detune: this.param(),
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
  // As in browsers, the context starts running a moment after `resume()`, not during the call.
  resume = () => Promise.resolve().then(() => this.set('running'));
  suspend = () => this.set('suspended');
  close = () => {
    this.closed = true;
    return this.set('closed');
  };
}

const windowWith = (audio: unknown) =>
  ({
    AudioContext: audio,
    setInterval: (run: () => void, ms: number) => setInterval(run, ms),
    clearInterval: (id: number) => {
      clearInterval(id);
    },
  }) as unknown as Window & typeof globalThis;

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};
const CUES: readonly Cue[] = ['score', 'lost', 'bomb', 'countdown', 'go', 'complete'];

describe('bandeja sound board', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is silent and unavailable without Web Audio', () => {
    expect(createWebAudioSoundBoard(null).status()).toBe('unavailable');
    expect(createWebAudioSoundBoard(windowWith(undefined)).status()).toBe('unavailable');
    const silent = createSilentSoundBoard();
    expect(() => {
      silent.play('score');
      silent.destroy();
    }).not.toThrow();
  });

  it('waits for a gesture, plays nothing meanwhile, then plays every cue', async () => {
    const board = createWebAudioSoundBoard(windowWith(FakeAudioContext));
    const ctx = FakeAudioContext.last as FakeAudioContext;
    expect(board.status()).toBe('blocked');
    board.play('score');
    expect(ctx.started).toEqual([]);

    const changes = vi.fn();
    board.onChange(changes);
    board.enable();
    await flush();
    expect(board.status()).toBe('on');
    expect(changes).toHaveBeenCalled();
    for (const cue of CUES) {
      const before = ctx.started.length;
      board.play(cue);
      expect(ctx.started.length).toBeGreaterThan(before);
    }
  });

  it('reads as on as soon as it is turned on, without flashing "blocked" while the browser resumes', async () => {
    const board = createWebAudioSoundBoard(windowWith(FakeAudioContext));
    const seen: string[] = [];
    board.onChange(() => seen.push(board.status()));
    board.enable();
    expect(board.status()).toBe('on');
    await flush();
    expect(seen).not.toContain('blocked');
    board.mute();
    board.enable();
    expect(board.status()).toBe('on');
  });

  it('plays the music of the mode only while on, and stops it', async () => {
    const board = createWebAudioSoundBoard(windowWith(FakeAudioContext));
    const ctx = FakeAudioContext.last as FakeAudioContext;
    board.setMusic('lobby');
    vi.advanceTimersByTime(200);
    expect(ctx.started).toEqual([]);
    board.enable();
    await flush();
    vi.advanceTimersByTime(200);
    expect(ctx.started.length).toBeGreaterThan(0);
    board.setMusic('match');
    ctx.currentTime += 5;
    vi.advanceTimersByTime(200);
    board.setMusic('none');
    const before = ctx.started.length;
    ctx.currentTime += 5;
    vi.advanceTimersByTime(200);
    expect(ctx.started.length).toBe(before);
  });

  it('mutes and unmutes', async () => {
    const board = createWebAudioSoundBoard(windowWith(FakeAudioContext));
    const ctx = FakeAudioContext.last as FakeAudioContext;
    board.enable();
    await flush();
    board.mute();
    await flush();
    expect(board.status()).toBe('muted');
    expect(ctx.state).toBe('suspended');
    board.play('lost');
    expect(ctx.started).toEqual([]);
    board.enable();
    await flush();
    expect(board.status()).toBe('on');
  });

  it('closes the audio context on destroy and ignores calls afterwards', async () => {
    const board = createWebAudioSoundBoard(windowWith(FakeAudioContext));
    const ctx = FakeAudioContext.last as FakeAudioContext;
    board.enable();
    await flush();
    board.destroy();
    await flush();
    expect(ctx.closed).toBe(true);
    board.play('score');
    expect(ctx.started).toEqual([]);
  });
});
