// The Display's sound (GDD §7, "Sound"): every effect, the electric motors and the two music loops are synthesised
// here with the Web Audio API, so the game ships no audio files. Browsers start audio only after a gesture on the
// page, so the board reports `blocked` until `enable()` is called from one. Without Web Audio it stays silent.
import type { Cue, EngineVoice, MusicMode } from './sound-cues.js';

/** `unavailable`: no Web Audio; `blocked`: waiting for a gesture; `muted`: turned off on the Display. */
export type SoundStatus = 'unavailable' | 'blocked' | 'on' | 'muted';

export interface SoundBoard {
  status(): SoundStatus;
  /** Called whenever `status()` may have changed. */
  onChange(listener: () => void): () => void;
  /** Turns the sound on; call it from a user gesture, or the browser keeps it blocked. */
  enable(): void;
  mute(): void;
  play(cue: Cue): void;
  /** The motors heard now; a lane left out falls silent. Cheap to call every frame. */
  setEngines(voices: readonly EngineVoice[]): void;
  setMusic(mode: MusicMode): void;
  destroy(): void;
}

export function createSilentSoundBoard(): SoundBoard {
  return {
    status: () => 'unavailable',
    onChange: () => () => undefined,
    enable: () => undefined,
    mute: () => undefined,
    play: () => undefined,
    setEngines: () => undefined,
    setMusic: () => undefined,
    destroy: () => undefined,
  };
}

const BUS = { sfx: 0.9, engines: 0.16, lobbyMusic: 0.22, raceMusic: 0.13 } as const;
/** The same cue again within this many seconds is dropped (five cars crossing the line together). */
const CUE_GAP_S = 0.05;
/** Music is scheduled this far ahead of the audio clock, topped up every `MUSIC_TICK_MS`. */
const MUSIC_AHEAD_S = 0.15;
const MUSIC_TICK_MS = 25;

const midi = (note: number) => 440 * 2 ** ((note - 69) / 12);

type Chord = readonly [number, number, number];

interface Song {
  readonly bpm: number;
  /** One chord per bar of 16 steps; the song loops over them. */
  readonly bars: readonly Chord[];
  readonly bus: number;
  play(chord: Chord, step: number, at: number, sixteenth: number): void;
}

interface Motor {
  readonly saw: OscillatorNode;
  readonly square: OscillatorNode;
  readonly filter: BiquadFilterNode;
  readonly amp: GainNode;
  frequency: number;
  gain: number;
}

interface ToneOptions {
  readonly type?: OscillatorType;
  /** Glide to this frequency over the tone. */
  readonly to?: number;
  readonly gain?: number;
  readonly destination?: AudioNode;
}

interface NoiseOptions {
  readonly filter: BiquadFilterType;
  readonly from: number;
  readonly to?: number;
  readonly q?: number;
  readonly gain: number;
  readonly destination?: AudioNode;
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
  const sfx = bus(BUS.sfx);
  const engines = bus(BUS.engines);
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
    osc.type = options.type ?? 'square';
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

  /** Brass-ish notes: a square with a triangle an octave below. Each note is `[midi, offset s, length s]`. */
  function fanfare(at: number, notes: readonly (readonly [number, number, number])[]): void {
    for (const [note, offset, length] of notes) {
      tone(midi(note), at + offset, length, { gain: 0.16 });
      tone(midi(note - 12), at + offset, length, { type: 'triangle', gain: 0.2 });
    }
  }

  const arpeggio = (at: number, frequencies: readonly number[], spacing: number, gain: number) => {
    frequencies.forEach((frequency, index) => {
      tone(frequency, at + index * spacing, spacing * 2.2, { type: 'triangle', gain });
    });
  };

  const RECIPES: Record<Cue, (at: number) => void> = {
    countdown: (at) => {
      tone(440, at, 0.24, { gain: 0.32 });
    },
    go: (at) => {
      tone(880, at, 0.7, { gain: 0.32 });
      tone(1320, at, 0.7, { type: 'triangle', gain: 0.14 });
    },
    lap: (at) => {
      tone(988, at, 0.07, { type: 'triangle', gain: 0.22 });
      tone(1319, at + 0.07, 0.1, { type: 'triangle', gain: 0.22 });
    },
    finalLap: (at) => {
      for (const ring of [at, at + 0.35]) {
        tone(1047, ring, 0.9, { type: 'triangle', gain: 0.3 });
        tone(2093, ring, 0.6, { type: 'sine', gain: 0.12 });
      }
    },
    finish: (at) => {
      arpeggio(at, [1047, 1319, 1568, 2093], 0.07, 0.24);
    },
    deslot: (at) => {
      // Tyres screech, then the car tumbles into the grass.
      noise(at, 0.35, { filter: 'bandpass', from: 3000, to: 1200, q: 4, gain: 0.35 });
      noise(at + 0.22, 0.45, { filter: 'lowpass', from: 1200, to: 150, gain: 0.5 });
      tone(140, at + 0.22, 0.3, { type: 'sine', to: 40, gain: 0.45 });
    },
    eliminated: (at) => {
      // A falling "wah-wah-wah-waaah": the last car across the line is out.
      [392, 370, 349].forEach((note, index) => {
        tone(note, at + index * 0.28, 0.26, { type: 'sawtooth', to: note * 0.97, gain: 0.14 });
      });
      tone(330, at + 0.84, 0.8, { type: 'sawtooth', to: 247, gain: 0.14 });
    },
    bananaSlip: (at) => {
      tone(300, at, 0.15, { type: 'sine', to: 900, gain: 0.32 });
      tone(900, at + 0.15, 0.25, { type: 'sine', to: 200, gain: 0.32 });
    },
    shieldBlock: (at) => {
      tone(660, at, 0.4, { gain: 0.16 });
      tone(1650, at, 0.3, { type: 'triangle', gain: 0.2 });
      noise(at, 0.08, { filter: 'highpass', from: 4000, gain: 0.25 });
    },
    pickup: (at) => {
      arpeggio(at, [660, 880, 1320], 0.06, 0.26);
    },
    shield: (at) => {
      tone(600, at, 0.5, { type: 'sine', to: 1800, gain: 0.24 });
      tone(604, at, 0.5, { type: 'triangle', to: 1808, gain: 0.1 });
    },
    boost: (at) => {
      noise(at, 0.6, { filter: 'bandpass', from: 400, to: 3500, q: 2, gain: 0.4 });
      tone(180, at, 0.5, { type: 'sawtooth', to: 720, gain: 0.14 });
    },
    bananaThrow: (at) => {
      tone(520, at, 0.22, { type: 'sine', to: 260, gain: 0.3 });
      tone(180, at + 0.2, 0.08, { gain: 0.14 });
    },
    raceEnd: (at) => {
      // After the finish chime of the winner, which arrives with it when the race ends at the first finish.
      fanfare(at + 0.4, [
        [67, 0, 0.14],
        [72, 0.16, 0.14],
        [76, 0.32, 0.14],
        [79, 0.48, 0.8],
      ]);
    },
    abort: (at) => {
      tone(440, at, 0.6, { type: 'sawtooth', to: 110, gain: 0.16 });
    },
    cupFanfare: (at) => {
      fanfare(at, [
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
    // Lobby: an easy-going loop while the players scan the QR Code.
    lobby: {
      bpm: 96,
      bars: [
        [60, 64, 67],
        [57, 60, 64],
        [53, 57, 60],
        [55, 59, 62],
      ],
      bus: BUS.lobbyMusic,
      play(chord, step, at, sixteenth) {
        if (step === 0 || step === 8) {
          tone(midi(chord[0] - 24), at, sixteenth * 7, {
            type: 'triangle',
            gain: 0.4,
            destination: music,
          });
        }
        if (step === 12) {
          tone(midi(chord[2] - 24), at, sixteenth * 3, {
            type: 'triangle',
            gain: 0.35,
            destination: music,
          });
        }
        if (step % 2 === 0) {
          const note = chord[(step / 2) % 3] ?? chord[0];
          tone(midi(note + 12), at, sixteenth * 1.6, {
            type: 'triangle',
            gain: 0.12,
            destination: music,
          });
        }
      },
    },
    // Race: a driving loop with a kick and hats, kept under the motors.
    race: {
      bpm: 150,
      bars: [
        [57, 60, 64],
        [53, 57, 60],
        [55, 59, 62],
        [52, 56, 59],
      ],
      bus: BUS.raceMusic,
      play(chord, step, at, sixteenth) {
        if (step % 4 === 0) {
          tone(150, at, 0.12, { type: 'sine', to: 45, gain: 0.5, destination: music });
        }
        if (step % 4 === 2) {
          noise(at, 0.04, { filter: 'highpass', from: 7000, gain: 0.12, destination: music });
        }
        if (step % 2 === 0) {
          const octave = (step / 2) % 2 === 0 ? 24 : 12;
          tone(midi(chord[0] - octave), at, sixteenth * 1.8, { gain: 0.1, destination: music });
        }
        const note = chord[step % 3] ?? chord[0];
        tone(midi(note + 12), at, sixteenth * 0.9, {
          type: 'triangle',
          gain: 0.06,
          destination: music,
        });
      },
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
  const motors = new Map<number, Motor>();

  function motor(lane: number): Motor {
    const existing = motors.get(lane);
    if (existing) return existing;
    const saw = ctx.createOscillator();
    saw.type = 'sawtooth';
    // Each lane a little out of tune with the others, so the motors are heard as several, not one.
    saw.detune.value = lane * 9;
    const square = ctx.createOscillator();
    square.type = 'square';
    square.detune.value = lane * 9 + 12;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 3;
    const amp = ctx.createGain();
    amp.gain.value = 0;
    saw.connect(filter);
    square.connect(filter);
    filter.connect(amp);
    amp.connect(engines);
    saw.start();
    square.start();
    const created: Motor = { saw, square, filter, amp, frequency: 0, gain: 0 };
    motors.set(lane, created);
    return created;
  }

  function tune(target: Motor, frequency: number, gain: number): void {
    // A frequency of 0 only silences the motor, keeping its last pitch.
    const samePitch = frequency === 0 || Math.abs(target.frequency - frequency) < 0.5;
    if (samePitch && Math.abs(target.gain - gain) < 0.005) return;
    const now = ctx.currentTime;
    if (frequency > 0) {
      target.saw.frequency.setTargetAtTime(frequency, now, 0.04);
      target.square.frequency.setTargetAtTime(frequency, now, 0.04);
      target.filter.frequency.setTargetAtTime(frequency * 3, now, 0.04);
      target.frequency = frequency;
    }
    target.amp.gain.setTargetAtTime(gain * 0.4, now, gain > target.gain ? 0.03 : 0.08);
    target.gain = gain;
  }

  let musicMode: MusicMode = 'none';
  let musicStep = 0;
  let musicAt = 0;
  let musicTimer: number | undefined;

  function pumpMusic(): void {
    if (musicMode === 'none' || !running()) return;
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
    play(cue) {
      if (!running()) return;
      const at = ctx.currentTime + 0.01;
      const last = lastPlayed.get(cue);
      if (last !== undefined && at - last < CUE_GAP_S) return;
      lastPlayed.set(cue, at);
      RECIPES[cue](at);
    },
    setEngines(voices) {
      if (!running()) return;
      const heard = new Set<number>();
      for (const voice of voices) {
        heard.add(voice.lane);
        tune(motor(voice.lane), voice.frequency, voice.gain);
      }
      for (const [lane, target] of motors) {
        if (!heard.has(lane)) tune(target, 0, 0);
      }
    },
    setMusic(mode) {
      if (destroyed || mode === musicMode) return;
      musicMode = mode;
      musicStep = 0;
      musicAt = 0;
      if (mode !== 'none') music.gain.setTargetAtTime(SONGS[mode].bus, ctx.currentTime, 0.1);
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
      for (const target of motors.values()) {
        target.saw.stop();
        target.square.stop();
      }
      motors.clear();
      listeners.clear();
      ctx.removeEventListener('statechange', notify);
      ctx.close().catch(() => undefined);
    },
  };
}
