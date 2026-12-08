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

const windowWith = (audio: unknown) =>
  ({ AudioContext: audio }) as unknown as Window & typeof globalThis;

const flush = () => Promise.resolve();

async function enabledBoard() {
  const board = createWebAudioSoundBoard(windowWith(FakeAudioContext));
  const ctx = FakeAudioContext.last as FakeAudioContext;
  board.enable();
  await flush();
  return { board, ctx };
}

describe('sound board', () => {
  it('is silent and unavailable without Web Audio', () => {
    expect(createWebAudioSoundBoard(null).status()).toBe('unavailable');
    expect(createWebAudioSoundBoard(windowWith(undefined)).status()).toBe('unavailable');
    const silent = createSilentSoundBoard();
    expect(() => {
      silent.play('go', 80);
      silent.destroy();
    }).not.toThrow();
  });

  it('is silent when the browser refuses to create the audio context', () => {
    const Refusing = function () {
      throw new Error('no audio');
    };
    expect(createWebAudioSoundBoard(windowWith(Refusing)).status()).toBe('unavailable');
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
      const before = ctx.started.length;
      ctx.currentTime += 1;
      board.play(cue);
      expect(ctx.started.length, cue).toBeGreaterThan(before);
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
    board.play('countdown');
    const once = ctx.started.length;
    board.play('countdown');
    expect(ctx.started.length).toBe(once);
    board.play('go');
    expect(ctx.started.length).toBeGreaterThan(once);
    const both = ctx.started.length;
    ctx.currentTime += 0.5;
    board.play('countdown');
    expect(ctx.started.length).toBe(both + once);
  });

  it('mutes and unmutes', async () => {
    const { board, ctx } = await enabledBoard();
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

  it('closes the audio context on destroy and ignores calls afterwards', async () => {
    const { board, ctx } = await enabledBoard();
    const changes = vi.fn();
    board.onChange(changes);
    board.destroy();
    await flush();
    expect(ctx.closed).toBe(true);
    board.play('go');
    board.enable();
    board.mute();
    expect(ctx.started).toEqual([]);
    expect(changes).not.toHaveBeenCalled();
  });
});
