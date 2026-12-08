// The big screen's sound (GDD §7, "Sound"): every effect is synthesised here with the Web Audio API, so the game
// ships no audio files. Adapted from Super Autorama's board (experiences cannot import each other). Browsers start
// audio only after a gesture on the page, so the board reports `blocked` until `enable()` is called from one.
// Without Web Audio it stays silent.
import type { Cue } from './sound-cues.js';

/** `unavailable`: no Web Audio; `blocked`: waiting for a gesture; `muted`: turned off on the big screen. */
export type SoundStatus = 'unavailable' | 'blocked' | 'on' | 'muted';

export interface SoundBoard {
  status(): SoundStatus;
  /** Called whenever `status()` may have changed. */
  onChange(listener: () => void): () => void;
  /** Turns the sound on; call it from a user gesture, or the browser keeps it blocked. */
  enable(): void;
  mute(): void;
  /** Plays `cue` in `delayMs` (default at once): the screen draws events that much after they arrive. */
  play(cue: Cue, delayMs?: number): void;
  destroy(): void;
}

export function createSilentSoundBoard(): SoundBoard {
  return {
    status: () => 'unavailable',
    onChange: () => () => undefined,
    enable: () => undefined,
    mute: () => undefined,
    play: () => undefined,
    destroy: () => undefined,
  };
}

const SFX_LEVEL = 0.9;
/** The same cue again within this many seconds is dropped (two levers switched by one platform, say). */
const CUE_GAP_S = 0.05;
/** Lead time so a cue is never scheduled in the past of the audio clock. */
const LEAD_S = 0.01;

const midi = (note: number) => 440 * 2 ** ((note - 69) / 12);
/** A factor around 1 by up to `amount` either way, so a sound heard over and over never repeats exactly. */
const vary = (amount: number) => 1 + (Math.random() * 2 - 1) * amount;

interface ToneOptions {
  readonly type?: OscillatorType;
  /** Glide to this frequency over the tone. */
  readonly to?: number;
  readonly gain?: number;
}

interface NoiseOptions {
  readonly filter: BiquadFilterType;
  readonly from: number;
  readonly to?: number;
  readonly q?: number;
  readonly gain: number;
}

/** A note of a phrase: `[midi, offset s, length s]`. */
type Note = readonly [number, number, number];

export function createWebAudioSoundBoard(win: (Window & typeof globalThis) | null): SoundBoard {
  const Context = win?.AudioContext;
  if (!win || !Context) return createSilentSoundBoard();
  let ctx: AudioContext;
  try {
    ctx = new Context();
  } catch {
    return createSilentSoundBoard();
  }

  const master = ctx.createGain();
  master.gain.value = 0.8;
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.ratio.value = 8;
  master.connect(limiter);
  limiter.connect(ctx.destination);
  const sfx = ctx.createGain();
  sfx.gain.value = SFX_LEVEL;
  sfx.connect(master);

  const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const samples = noiseBuffer.getChannelData(0);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;

  /** Attack, then an exponential decay to silence at `at + duration`. */
  function envelope(peak: number, at: number, duration: number): GainNode {
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(peak, at + Math.min(0.005, duration / 4));
    amp.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    return amp;
  }

  function tone(frequency: number, at: number, duration: number, options: ToneOptions = {}): void {
    const osc = ctx.createOscillator();
    osc.type = options.type ?? 'triangle';
    osc.frequency.setValueAtTime(frequency, at);
    if (options.to !== undefined)
      osc.frequency.exponentialRampToValueAtTime(options.to, at + duration);
    const amp = envelope(options.gain ?? 0.3, at, duration);
    osc.connect(amp);
    amp.connect(sfx);
    osc.onended = () => {
      osc.disconnect();
      amp.disconnect();
    };
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  function noise(at: number, duration: number, options: NoiseOptions): void {
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = options.filter;
    filter.Q.value = options.q ?? 1;
    filter.frequency.setValueAtTime(options.from, at);
    if (options.to !== undefined)
      filter.frequency.exponentialRampToValueAtTime(options.to, at + duration);
    const amp = envelope(options.gain, at, duration);
    source.connect(filter);
    filter.connect(amp);
    amp.connect(sfx);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      amp.disconnect();
    };
    source.start(at);
    source.stop(at + duration + 0.02);
  }

  /** A soft brass-like phrase: a triangle with a sine an octave below. */
  function phrase(at: number, notes: readonly Note[], gain = 0.22): void {
    for (const [note, offset, length] of notes) {
      tone(midi(note), at + offset, length, { gain });
      tone(midi(note - 12), at + offset, length, { type: 'sine', gain: gain * 0.9 });
    }
  }

  const RECIPES: Record<Cue, (at: number) => void> = {
    countdown: (at) => {
      tone(587, at, 0.2, { gain: 0.34 });
      tone(1175, at, 0.12, { type: 'sine', gain: 0.08 });
    },
    go: (at) => {
      tone(1175, at, 0.55, { gain: 0.34 });
      tone(1760, at, 0.45, { type: 'sine', gain: 0.12 });
      tone(587, at, 0.4, { type: 'square', gain: 0.05 });
    },
    // Fire's gem: a warm two-note chime with a crackle.
    gemFire: (at) => {
      tone(880, at, 0.12, { gain: 0.26 });
      tone(1319, at + 0.06, 0.26, { gain: 0.24 });
      noise(at, 0.08, { filter: 'highpass', from: 5000, gain: 0.08 });
    },
    // Water's gem: a bubbly blip rising into a bright chime.
    gemWater: (at) => {
      tone(660, at, 0.09, { type: 'sine', to: 1320, gain: 0.3 });
      tone(1568, at + 0.07, 0.28, { gain: 0.2 });
    },
    // After the chime of the last gem, which arrives with it.
    doorOpen: (at) => {
      const start = at + 0.12;
      tone(262, start, 0.4, { type: 'sine', to: 523, gain: 0.16 });
      [523, 659, 784, 1047].forEach((frequency, index) => {
        tone(frequency, start + index * 0.06, 0.16, { gain: 0.2 });
      });
    },
    // Water in lava: a sizzle over a dull thump.
    deathLava: (at) => {
      noise(at, 0.6, { filter: 'bandpass', from: 4000, to: 7000, q: 1.2, gain: 0.35 });
      noise(at, 0.12, { filter: 'lowpass', from: 600, gain: 0.3 });
      tone(220, at, 0.3, { type: 'sawtooth', to: 70, gain: 0.1 });
    },
    // Fire in water: a splash, then steam.
    deathWater: (at) => {
      noise(at, 0.4, { filter: 'lowpass', from: 3000, to: 300, gain: 0.45 });
      tone(500, at, 0.18, { type: 'sine', to: 140, gain: 0.35 });
      noise(at + 0.1, 0.5, { filter: 'highpass', from: 6000, gain: 0.12 });
    },
    // Acid: a hiss with bubbles popping in it.
    deathAcid: (at) => {
      noise(at, 0.55, { filter: 'bandpass', from: 1500, q: 5, gain: 0.3 });
      [0, 0.08, 0.17, 0.27, 0.34].forEach((offset, index) => {
        const from = 260 + index * 40;
        tone(from, at + offset, 0.07, { type: 'sine', to: from * 2.4, gain: 0.22 });
      });
    },
    respawn: (at) => {
      tone(392, at, 0.45, { type: 'sine', to: 1176, gain: 0.22 });
      tone(784, at + 0.05, 0.4, { to: 2352, gain: 0.07 });
    },
    // Footsteps come several times a second from both players: soft, short and a little different each time.
    // Fire's: a dry crackle of embers.
    stepFire: (at) => {
      const pitch = vary(0.12);
      noise(at, 0.04, { filter: 'bandpass', from: 2600 * pitch, q: 1.5, gain: 0.07 });
      tone(160 * pitch, at, 0.05, { type: 'sine', to: 90, gain: 0.07 });
    },
    // Water's: a small wet plip.
    stepWater: (at) => {
      const pitch = vary(0.12);
      tone(520 * pitch, at, 0.06, { type: 'sine', to: 260 * pitch, gain: 0.09 });
      noise(at, 0.03, { filter: 'lowpass', from: 1800, gain: 0.04 });
    },
    // Fire's jump: a whoosh of flame going up.
    jumpFire: (at) => {
      const pitch = vary(0.06);
      noise(at, 0.2, {
        filter: 'bandpass',
        from: 700 * pitch,
        to: 2800 * pitch,
        q: 1.2,
        gain: 0.2,
      });
      tone(260 * pitch, at, 0.16, { to: 520 * pitch, gain: 0.1 });
    },
    // Water's jump: a rising bloop.
    jumpWater: (at) => {
      const pitch = vary(0.06);
      tone(280 * pitch, at, 0.15, { type: 'sine', to: 840 * pitch, gain: 0.24 });
      tone(1100 * pitch, at + 0.05, 0.07, { type: 'sine', to: 1500 * pitch, gain: 0.06 });
    },
    leverOn: (at) => {
      noise(at, 0.025, { filter: 'highpass', from: 3500, gain: 0.3 });
      tone(1047, at, 0.05, { type: 'square', gain: 0.06 });
      tone(784, at + 0.03, 0.1, { gain: 0.2 });
    },
    leverOff: (at) => {
      noise(at, 0.025, { filter: 'highpass', from: 2500, gain: 0.3 });
      tone(523, at + 0.03, 0.12, { gain: 0.2 });
      tone(130, at, 0.12, { type: 'sine', to: 70, gain: 0.25 });
    },
    buttonDown: (at) => {
      tone(200, at, 0.1, { type: 'sine', to: 100, gain: 0.35 });
      noise(at, 0.04, { filter: 'lowpass', from: 1200, gain: 0.2 });
    },
    buttonUp: (at) => {
      tone(150, at, 0.08, { type: 'sine', to: 260, gain: 0.25 });
    },
    clockTick: (at) => {
      tone(1568, at, 0.05, { type: 'sine', gain: 0.28 });
      tone(3136, at, 0.025, { gain: 0.05 });
    },
    cleared: (at) => {
      phrase(at, [
        [67, 0, 0.14],
        [72, 0.16, 0.14],
        [76, 0.32, 0.14],
        [79, 0.48, 0.7],
      ]);
    },
    failed: (at) => {
      phrase(at, [
        [67, 0, 0.26],
        [66, 0.3, 0.26],
        [65, 0.6, 0.26],
        [64, 0.9, 0.8],
      ]);
    },
    finished: (at) => {
      phrase(at, [
        [72, 0, 0.16],
        [72, 0.18, 0.16],
        [76, 0.36, 0.16],
        [79, 0.54, 0.32],
        [76, 0.9, 0.16],
        [79, 1.08, 0.16],
        [84, 1.26, 1.2],
        [76, 1.26, 1.2],
      ]);
    },
  };

  let muted = false;
  let destroyed = false;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  ctx.addEventListener('statechange', notify);
  const running = () => !destroyed && !muted && ctx.state === 'running';
  const lastPlayed = new Map<Cue, number>();

  return {
    status() {
      if (muted) return 'muted';
      return ctx.state === 'running' ? 'on' : 'blocked';
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    enable() {
      if (destroyed) return;
      muted = false;
      ctx.resume().then(notify, notify);
      notify();
    },
    mute() {
      if (destroyed) return;
      muted = true;
      ctx.suspend().then(notify, notify);
      notify();
    },
    play(cue, delayMs = 0) {
      if (!running()) return;
      const at = ctx.currentTime + LEAD_S + Math.max(0, delayMs) / 1000;
      const last = lastPlayed.get(cue);
      if (last !== undefined && Math.abs(at - last) < CUE_GAP_S) return;
      lastPlayed.set(cue, at);
      RECIPES[cue](at);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      listeners.clear();
      ctx.removeEventListener('statechange', notify);
      ctx.close().catch(() => undefined);
    },
  };
}
