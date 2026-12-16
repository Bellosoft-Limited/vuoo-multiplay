// The big screen's sound (GDD §7, "Sound"): every effect and both music loops are synthesised here with the Web
// Audio API, so the game ships no audio files. Adapted from Super Autorama's board (experiences cannot import each
// other). Two channels, the music and the effects, turn on and off apart. Browsers start audio only after a gesture
// on the page, so a channel that is on reports `blocked` until `enable()` or `unlock()` is called from one. Without
// Web Audio it stays silent.
import type { Cue, MusicMode } from './sound-cues.js';

/** What the big screen's two sound buttons turn on and off: the music loops, and every effect (`Cue`). */
export const SOUND_CHANNELS = ['music', 'effects'] as const;
export type SoundChannel = (typeof SOUND_CHANNELS)[number];

/**
 * A channel's status. `unavailable`: no Web Audio; `blocked`: on, waiting for a gesture; `muted`: turned off on the big
 * screen.
 */
export type SoundStatus = 'unavailable' | 'blocked' | 'on' | 'muted';

export interface SoundBoard {
  status(channel: SoundChannel): SoundStatus;
  /** Called whenever a `status()` may have changed. */
  onChange(listener: () => void): () => void;
  /** Turns `channel` on; call it from a user gesture, or the browser keeps it blocked. */
  enable(channel: SoundChannel): void;
  /** Turns `channel` off; the other one plays on. */
  mute(channel: SoundChannel): void;
  /** Lifts the browser's block from a user gesture, turning no channel on or off. */
  unlock(): void;
  /** Plays effect `cue` in `delayMs` (default at once): the screen draws events that much after they arrive. */
  play(cue: Cue, delayMs?: number): void;
  /** The loop to play while the music is on; `none` stops it. A new loop starts from its first bar. */
  setMusic(mode: MusicMode): void;
  destroy(): void;
}

export function createSilentSoundBoard(): SoundBoard {
  return {
    status: () => 'unavailable',
    onChange: () => () => undefined,
    enable: () => undefined,
    mute: () => undefined,
    unlock: () => undefined,
    play: () => undefined,
    setMusic: () => undefined,
    destroy: () => undefined,
  };
}

/** Volumes of the effects and of each loop, under the master. The level's loop stays under the effects. */
const BUS = { effects: 0.9, lobbyMusic: 0.2, levelMusic: 0.13 } as const;
/** How fast a channel fades out or back in when its button is pressed, in s (a time constant). */
const FADE_S = 0.05;
/** Music is scheduled this far ahead of the audio clock, topped up every `MUSIC_TICK_MS`. */
const MUSIC_AHEAD_S = 0.15;
const MUSIC_TICK_MS = 25;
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
  /** Default: the effects. */
  readonly destination?: AudioNode;
}

interface NoiseOptions {
  readonly filter: BiquadFilterType;
  readonly from: number;
  readonly to?: number;
  readonly q?: number;
  readonly gain: number;
  /** Default: the effects. */
  readonly destination?: AudioNode;
}

/** A note of a phrase: `[midi, offset s, length s]`. */
type Note = readonly [number, number, number];

/** Three midi notes, low to high. */
type Chord = readonly [number, number, number];

interface Song {
  readonly bpm: number;
  /** One chord per bar of 16 steps; the song loops over them. */
  readonly bars: readonly Chord[];
  readonly bus: number;
  play(chord: Chord, step: number, at: number, sixteenth: number): void;
}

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
  const bus = (level: number) => {
    const node = ctx.createGain();
    node.gain.value = level;
    node.connect(master);
    return node;
  };
  const sfx = bus(BUS.effects);
  const music = bus(BUS.lobbyMusic);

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
    amp.connect(options.destination ?? sfx);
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
    amp.connect(options.destination ?? sfx);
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

  const SONGS: Record<Exclude<MusicMode, 'none'>, Song> = {
    // Lobby: a calm loop in A minor while the players join: a deep pulse, a rippling arpeggio and a drop now and then.
    lobby: {
      bpm: 88,
      bars: [
        [57, 60, 64],
        [57, 60, 65],
        [55, 60, 64],
        [55, 59, 62],
      ],
      bus: BUS.lobbyMusic,
      play(chord, step, at, sixteenth) {
        if (step === 0 || step === 8) {
          tone(midi(chord[0] - 24), at, sixteenth * 7, {
            type: 'triangle',
            gain: 0.32,
            destination: music,
          });
        }
        if (step % 2 === 0) {
          const note = chord[[0, 1, 2, 1][(step / 2) % 4] ?? 0] ?? chord[0];
          tone(midi(note + 12), at, sixteenth * 1.8, {
            type: 'sine',
            gain: 0.13,
            destination: music,
          });
        }
        if (step === 6 || step === 14) {
          tone(midi(chord[2] + 24), at, sixteenth * 2, {
            type: 'sine',
            to: midi(chord[2] + 19),
            gain: 0.04,
            destination: music,
          });
        }
      },
    },
    // Level: an adventurous loop in D minor, under the effects: a soft kick and shaker, a walking bass and a plucked
    // figure.
    level: {
      bpm: 112,
      bars: [
        [57, 62, 65],
        [58, 62, 65],
        [55, 60, 64],
        [57, 61, 64],
      ],
      bus: BUS.levelMusic,
      play(chord, step, at, sixteenth) {
        if (step === 0 || step === 8 || step === 11) {
          tone(140, at, 0.12, { type: 'sine', to: 45, gain: 0.4, destination: music });
        }
        if (step % 4 === 2) {
          noise(at, 0.035, { filter: 'highpass', from: 6000, gain: 0.08, destination: music });
        }
        if (step % 2 === 0) {
          const octave = step % 4 === 0 ? 24 : 12;
          tone(midi(chord[0] - octave), at, sixteenth * 1.7, {
            type: 'triangle',
            gain: 0.22,
            destination: music,
          });
        }
        const pluck = [0, 3, 6, 10, 12].indexOf(step);
        if (pluck >= 0) {
          tone(midi((chord[pluck % 3] ?? chord[0]) + 12), at, sixteenth * 1.5, {
            gain: 0.08,
            destination: music,
          });
        }
      },
    },
  };

  let musicMode: MusicMode = 'none';
  let musicStep = 0;
  let musicAt = 0;
  let musicTimer: number | undefined;

  const on: Record<SoundChannel, boolean> = { music: true, effects: true };
  const level: Record<SoundChannel, () => number> = {
    music: () => (musicMode === 'none' ? BUS.lobbyMusic : SONGS[musicMode].bus),
    effects: () => BUS.effects,
  };
  const channelBus: Record<SoundChannel, GainNode> = { music, effects: sfx };
  let destroyed = false;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  ctx.addEventListener('statechange', notify);
  const running = (channel: SoundChannel) => !destroyed && on[channel] && ctx.state === 'running';
  const lastPlayed = new Map<Cue, number>();

  function pumpMusic(): void {
    if (musicMode === 'none' || !running('music')) return;
    const song = SONGS[musicMode];
    const sixteenth = 60 / song.bpm / 4;
    // After a pause (blocked, muted, hidden tab) start again from now, not by catching up.
    if (musicAt < ctx.currentTime) musicAt = ctx.currentTime + 0.05;
    while (musicAt < ctx.currentTime + MUSIC_AHEAD_S) {
      const chord = song.bars[Math.floor(musicStep / 16) % song.bars.length];
      if (chord) song.play(chord, musicStep % 16, musicAt, sixteenth);
      musicAt += sixteenth;
      musicStep += 1;
    }
  }

  /** Turning a channel on wakes the browser's audio (from a gesture); turning the last one off lets it rest. */
  function turn(channel: SoundChannel, value: boolean): void {
    if (destroyed) return;
    on[channel] = value;
    channelBus[channel].gain.setTargetAtTime(value ? level[channel]() : 0, ctx.currentTime, FADE_S);
    if (value) ctx.resume().then(notify, notify);
    else if (!on.music && !on.effects) ctx.suspend().then(notify, notify);
    notify();
  }

  return {
    status(channel) {
      if (!on[channel]) return 'muted';
      return ctx.state === 'running' ? 'on' : 'blocked';
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    enable(channel) {
      turn(channel, true);
    },
    mute(channel) {
      turn(channel, false);
    },
    unlock() {
      if (destroyed || (!on.music && !on.effects)) return;
      ctx.resume().then(notify, notify);
    },
    play(cue, delayMs = 0) {
      if (!running('effects')) return;
      const at = ctx.currentTime + LEAD_S + Math.max(0, delayMs) / 1000;
      const last = lastPlayed.get(cue);
      if (last !== undefined && Math.abs(at - last) < CUE_GAP_S) return;
      lastPlayed.set(cue, at);
      RECIPES[cue](at);
    },
    setMusic(mode) {
      if (destroyed || mode === musicMode) return;
      musicMode = mode;
      musicStep = 0;
      musicAt = 0;
      if (mode !== 'none' && on.music) {
        music.gain.setTargetAtTime(SONGS[mode].bus, ctx.currentTime, 0.1);
      }
      if (mode === 'none' && musicTimer !== undefined) {
        win.clearInterval(musicTimer);
        musicTimer = undefined;
      } else if (mode !== 'none' && musicTimer === undefined) {
        musicTimer = win.setInterval(pumpMusic, MUSIC_TICK_MS);
      }
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (musicTimer !== undefined) win.clearInterval(musicTimer);
      listeners.clear();
      ctx.removeEventListener('statechange', notify);
      ctx.close().catch(() => undefined);
    },
  };
}
