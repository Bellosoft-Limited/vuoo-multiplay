import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createSilentSoundBoard, createWebAudioSoundBoard } from './sound-board.js';
import { CUES } from './sound-cues.js';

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
  resume = () => this.set('running');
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

const flush = () => Promise.resolve();

describe('sound board', () => {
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
      silent.play('go');
      silent.setEngines([{ lane: 0, frequency: 100, gain: 1 }]);
      silent.setMusic('race');
      silent.destroy();
    }).not.toThrow();
  });

  it('waits for a gesture, plays nothing meanwhile, then plays every cue', async () => {
    const board = createWebAudioSoundBoard(windowWith(FakeAudioContext));
    const ctx = FakeAudioContext.last as FakeAudioContext;
    expect(board.status()).toBe('blocked');
    board.play('go');
    expect(ctx.started).toEqual([]);

    const changes = vi.fn();
    board.onChange(changes);
    board.enable();
    await flush();
    expect(board.status()).toBe('on');
    expect(changes).toHaveBeenCalled();
    for (const cue of CUES) {
      ctx.currentTime += 1;
      board.play(cue);
    }
    expect(ctx.started.length).toBeGreaterThan(CUES.length);
  });

  it('drops the same cue repeated at once', async () => {
    const board = createWebAudioSoundBoard(windowWith(FakeAudioContext));
    const ctx = FakeAudioContext.last as FakeAudioContext;
    board.enable();
    await flush();
    board.play('countdown');
    const once = ctx.started.length;
    board.play('countdown');
    expect(ctx.started.length).toBe(once);
    ctx.currentTime += 0.5;
    board.play('countdown');
    expect(ctx.started.length).toBe(once * 2);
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
    board.play('go');
    expect(ctx.started).toEqual([]);
    board.enable();
    await flush();
    expect(board.status()).toBe('on');
  });

  it('starts one motor per lane once, and schedules music only while on', async () => {
    const board = createWebAudioSoundBoard(windowWith(FakeAudioContext));
    const ctx = FakeAudioContext.last as FakeAudioContext;
    board.setMusic('lobby');
    vi.advanceTimersByTime(200);
    expect(ctx.started).toEqual([]);

    board.enable();
    await flush();
    board.setEngines([
      { lane: 0, frequency: 120, gain: 0.5 },
      { lane: 2, frequency: 300, gain: 1 },
    ]);
    board.setEngines([{ lane: 0, frequency: 130, gain: 0.6 }]);
    // Two oscillators per motor.
    expect(ctx.started.filter((kind) => kind === 'oscillator')).toHaveLength(4);

    vi.advanceTimersByTime(200);
    expect(ctx.started.length).toBeGreaterThan(4);
    board.setMusic('none');
    const before = ctx.started.length;
    ctx.currentTime += 5;
    vi.advanceTimersByTime(200);
    expect(ctx.started.length).toBe(before);
  });

  it('closes the audio context on destroy and ignores calls afterwards', async () => {
    const board = createWebAudioSoundBoard(windowWith(FakeAudioContext));
    const ctx = FakeAudioContext.last as FakeAudioContext;
    board.enable();
    await flush();
    board.setMusic('race');
    board.destroy();
    await flush();
    expect(ctx.closed).toBe(true);
    const before = ctx.started.length;
    board.play('go');
    vi.advanceTimersByTime(200);
    expect(ctx.started.length).toBe(before);
  });
});
