// The big screen's sound (GDD §7, "Sound"): short effects and two music loops synthesised with the Web Audio API, so
// the game ships no audio files. Browsers start audio only after a gesture on the page, so the board reports `blocked` until `enable()`
// is called from one. Without Web Audio it stays silent. Adapted from Super Autorama's board (a game never imports
// another game).

/**
 * `score`: the pair scored the lit target; `lost`: the ball fell into a trap, a moving hole or off a side; `bomb`: the
 * ball fell into a bomb; `countdown`: each of 3, 2, 1; `go`: the match starts or resumes; `complete`: the pair scored
 * every target.
 */
export type Cue = 'score' | 'lost' | 'bomb' | 'countdown' | 'go' | 'complete';

/** The music loop playing: an easy-going one in the lobby, a livelier one during play, or none. */
export type MusicMode = 'none' | 'lobby' | 'match';

/** `unavailable`: no Web Audio; `blocked`: waiting for a gesture; `muted`: turned off on the big screen. */
export type SoundStatus = 'unavailable' | 'blocked' | 'on' | 'muted';

export interface SoundBoard {
  status(): SoundStatus;
  /** Called whenever `status()` may have changed. */
  onChange(listener: () => void): () => void;
  /** Turns the sound on; call it from a user gesture, or the browser keeps it blocked. */
  enable(): void;
  mute(): void;
  play(cue: Cue): void;
  /** Cheap to call on every state: only a change of mode does something. */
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
    setMusic: () => undefined,
    destroy: () => undefined,
  };
}

interface ToneOptions {
  readonly type?: OscillatorType;
  /** Glide to this frequency over the tone. */
  readonly to?: number;
  readonly gain?: number;
  readonly destination?: AudioNode;
}

const midi = (note: number) => 440 * 2 ** ((note - 69) / 12);

/** Effects and music levels: the music stays under the effects. */
const BUS = { effects: 0.9, lobby: 0.2, match: 0.14 } as const;
/** Music is scheduled this far ahead of the audio clock, topped up every `MUSIC_TICK_MS`. */
const MUSIC_AHEAD_S = 0.15;
const MUSIC_TICK_MS = 25;

/** One bar of a song: its chord (four MIDI notes, low to high) and its tune as `[sixteenth, MIDI note]`. */
interface Bar {
  readonly chord: readonly [number, number, number, number];
  readonly tune: readonly (readonly [number, number])[];
}

interface Song {
  readonly bpm: number;
  /** Sixteenths per bar: 12 for a waltz, 16 for four beats. */
  readonly steps: number;
  /** The song loops over them. */
  readonly bars: readonly Bar[];
  /** Schedules one sixteenth of the bar at audio time `at`. */
  play(bar: Bar, step: number, at: number, sixteenth: number): void;
}

/** The note of the tune on this sixteenth, if any. */
const tuneAt = (bar: Bar, step: number) => bar.tune.find(([at]) => at === step)?.[1];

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
  master.gain.value = 0.7;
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
  const effects = bus(BUS.effects);
  const music = bus(BUS.lobby);

  /** One note: a quick attack, then an exponential decay to silence at `at + duration`. */
  function tone(frequency: number, at: number, duration: number, options: ToneOptions = {}): void {
    const osc = ctx.createOscillator();
    osc.type = options.type ?? 'triangle';
    osc.frequency.setValueAtTime(frequency, at);
    if (options.to !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(options.to, at + duration);
    }
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.exponentialRampToValueAtTime(options.gain ?? 0.3, at + Math.min(0.01, duration / 4));
    amp.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(amp);
    amp.connect(options.destination ?? effects);
    osc.onended = () => {
      osc.disconnect();
      amp.disconnect();
    };
    osc.start(at);
    osc.stop(at + duration + 0.02);
  }

  const RECIPES: Record<Cue, (at: number) => void> = {
    // A bright rising arpeggio (C major up to the octave) with a sparkle on top: the pair did it.
    score: (at) => {
      [72, 76, 79, 84].forEach((note, index) => {
        const start = at + index * 0.075;
        tone(midi(note), start, 0.22, { gain: 0.26 });
        tone(midi(note + 12), start, 0.12, { type: 'sine', gain: 0.08 });
      });
      tone(midi(88), at + 0.3, 0.5, { type: 'sine', gain: 0.16 });
      tone(midi(91), at + 0.36, 0.45, { type: 'sine', gain: 0.1 });
    },
    // The ball drops down the hole with a falling whistle, then a low thud and a sour two-note "uh-oh".
    lost: (at) => {
      tone(880, at, 0.32, { type: 'sine', to: 160, gain: 0.28 });
      tone(120, at + 0.3, 0.22, { type: 'sine', to: 50, gain: 0.5 });
      tone(midi(55), at + 0.5, 0.18, { type: 'square', gain: 0.07 });
      tone(midi(51), at + 0.7, 0.4, { type: 'square', gain: 0.07 });
    },
    // A bomb: a short hiss of the fuse, then a deep boom with a rough crackle over it.
    bomb: (at) => {
      tone(2400, at, 0.12, { type: 'sawtooth', to: 1200, gain: 0.05 });
      tone(180, at + 0.1, 0.7, { type: 'sawtooth', to: 30, gain: 0.32 });
      tone(90, at + 0.1, 0.9, { type: 'sine', to: 28, gain: 0.6 });
      tone(320, at + 0.12, 0.35, { type: 'square', to: 60, gain: 0.08 });
      tone(midi(50), at + 0.85, 0.4, { type: 'square', gain: 0.06 });
    },
    // A short beep for 3, 2 and 1, and a higher, longer one for "Go!".
    countdown: (at) => {
      tone(midi(69), at, 0.18, { type: 'square', gain: 0.12 });
      tone(midi(69), at, 0.22, { type: 'sine', gain: 0.2 });
    },
    go: (at) => {
      tone(midi(81), at, 0.55, { type: 'square', gain: 0.12 });
      tone(midi(81), at, 0.6, { type: 'sine', gain: 0.22 });
      tone(midi(88), at + 0.02, 0.5, { type: 'triangle', gain: 0.1 });
    },
    // Every target scored: a brass-like fanfare, after the point's arpeggio that arrives with it, and a sparkle.
    complete: (at) => {
      const start = at + 0.45;
      const fanfare: readonly (readonly [number, number, number])[] = [
        [67, 0, 0.14],
        [67, 0.16, 0.14],
        [67, 0.32, 0.14],
        [72, 0.48, 0.5],
        [70, 1.0, 0.24],
        [74, 1.26, 0.24],
        [72, 1.52, 1.1],
        [76, 1.52, 1.1],
        [79, 1.52, 1.1],
      ];
      for (const [note, offset, length] of fanfare) {
        tone(midi(note), start + offset, length, { type: 'square', gain: 0.07 });
        tone(midi(note - 12), start + offset, length, { type: 'triangle', gain: 0.16 });
      }
      [84, 88, 91, 96].forEach((note, index) => {
        tone(midi(note), start + 1.6 + index * 0.08, 0.5, { type: 'sine', gain: 0.07 });
      });
    },
  };

  /** A wooden bar struck by a mallet: the note and its bright fourth-harmonic knock. */
  function mallet(note: number, at: number, duration: number, gain: number): void {
    const frequency = midi(note);
    tone(frequency, at, duration, { type: 'sine', gain, destination: music });
    tone(frequency * 4, at, Math.min(0.06, duration), {
      type: 'sine',
      gain: gain * 0.3,
      destination: music,
    });
  }

  /** A music-box tine: a high, ringing note with a glassy third harmonic. */
  function tine(note: number, at: number, gain: number): void {
    const frequency = midi(note);
    tone(frequency, at, 1.1, { type: 'sine', gain, destination: music });
    tone(frequency * 3, at, 0.15, { type: 'sine', gain: gain * 0.25, destination: music });
  }

  /** A woodblock click for the clave. */
  function woodblock(at: number): void {
    tone(1750, at, 0.05, { type: 'sine', to: 1250, gain: 0.16, destination: music });
  }

  const SONGS: Record<Exclude<MusicMode, 'none'>, Song> = {
    // Lobby: a music-box waltz in 3/4 (Dmaj7, Bm7, Gmaj7, A7) while the pair scans the QR Code and presses Ready.
    lobby: {
      bpm: 84,
      steps: 12,
      bars: [
        {
          chord: [62, 66, 69, 73],
          tune: [
            [0, 81],
            [6, 78],
            [8, 76],
          ],
        },
        {
          chord: [59, 62, 66, 69],
          tune: [
            [0, 74],
            [4, 78],
            [8, 81],
          ],
        },
        {
          chord: [55, 59, 62, 66],
          tune: [
            [0, 83],
            [6, 81],
            [8, 78],
          ],
        },
        {
          chord: [57, 61, 64, 67],
          tune: [
            [0, 76],
            [4, 73],
            [8, 79],
          ],
        },
      ],
      play(bar, step, at, sixteenth) {
        const [root, ...upper] = bar.chord;
        // Oom-pah-pah: a soft low root on the first beat, the chord on the other two.
        if (step === 0) {
          tone(midi(root - 24), at, sixteenth * 11, {
            type: 'sine',
            gain: 0.32,
            destination: music,
          });
        }
        if (step === 4 || step === 8) {
          for (const note of upper) mallet(note, at, sixteenth * 3, 0.05);
        }
        const note = tuneAt(bar, step);
        if (note !== undefined) tine(note + 12, at, 0.1);
      },
    },
    // Match: a light marimba groove with a bossa bass and a woodblock clave (Am7, D7, Gmaj7, Em7).
    match: {
      bpm: 112,
      steps: 16,
      bars: [
        {
          chord: [57, 60, 64, 67],
          tune: [
            [0, 76],
            [3, 79],
            [6, 81],
            [10, 79],
            [12, 76],
          ],
        },
        {
          chord: [50, 54, 57, 60],
          tune: [
            [0, 74],
            [3, 78],
            [6, 81],
            [12, 78],
          ],
        },
        {
          chord: [55, 59, 62, 66],
          tune: [
            [0, 79],
            [3, 83],
            [6, 81],
            [10, 78],
            [12, 74],
          ],
        },
        {
          chord: [52, 55, 59, 62],
          tune: [
            [0, 76],
            [4, 74],
            [8, 71],
            [12, 74],
          ],
        },
      ],
      play(bar, step, at, sixteenth) {
        const [root, ...upper] = bar.chord;
        // Bossa bass: the root, then the fifth, each answered just before the next beat.
        const bass = { 0: root, 6: root, 8: root + 7, 14: root + 7 }[step];
        if (bass !== undefined) {
          const long = step === 0 || step === 8;
          tone(midi(bass - 24), at, sixteenth * (long ? 5 : 2), {
            type: 'sine',
            gain: 0.36,
            destination: music,
          });
        }
        // 3-2 son clave.
        if ([0, 3, 6, 10, 12].includes(step)) woodblock(at);
        // Marimba chords off the beat.
        if (step === 2 || step === 7 || step === 11) {
          for (const note of upper) mallet(note, at, sixteenth * 2, 0.045);
        }
        const note = tuneAt(bar, step);
        if (note !== undefined) mallet(note, at, sixteenth * 2.5, 0.13);
      },
    },
  };

  let muted = false;
  let destroyed = false;
  /** `enable()` asked the browser to resume and it has not answered yet: shown as on, so the button does not flicker. */
  let resuming = false;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  ctx.addEventListener('statechange', notify);
  const running = () => !destroyed && !muted && ctx.state === 'running';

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
      const bar = song.bars[Math.floor(musicStep / song.steps) % song.bars.length];
      if (bar) song.play(bar, musicStep % song.steps, musicAt, sixteenth);
      musicAt += sixteenth;
      musicStep += 1;
    }
  }

  return {
    status() {
      if (muted) return 'muted';
      return ctx.state === 'running' || resuming ? 'on' : 'blocked';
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
      resuming = true;
      const settled = () => {
        resuming = false;
        notify();
      };
      ctx.resume().then(settled, settled);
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
      RECIPES[cue](ctx.currentTime + 0.01);
    },
    setMusic(mode) {
      if (destroyed || mode === musicMode) return;
      musicMode = mode;
      musicStep = 0;
      musicAt = 0;
      if (mode !== 'none') music.gain.setTargetAtTime(BUS[mode], ctx.currentTime, 0.1);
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
