// The sound effects (GDD 5), synthesised with the Web Audio API so the game ships no audio files. Each effect is a
// few short notes; the player can mute them. Without Web Audio (or before the browser allows sound) nothing plays
// and nothing fails.
import type { Effect } from './controller-model.js';

interface Note {
  /** Seconds after the effect starts. */
  at: number;
  seconds: number;
  from: number;
  to: number;
  wave: OscillatorType;
  volume: number;
}

/** The notes of each effect: a soft blip, a rising sweep, a falling thud and a short rising arpeggio. */
const NOTES: Record<Effect, readonly Note[]> = {
  insert: [{ at: 0, seconds: 0.09, from: 520, to: 700, wave: 'sine', volume: 0.18 }],
  push: [{ at: 0, seconds: 0.16, from: 220, to: 420, wave: 'triangle', volume: 0.2 }],
  fall: [{ at: 0, seconds: 0.2, from: 320, to: 90, wave: 'square', volume: 0.08 }],
  tick: [{ at: 0, seconds: 0.07, from: 880, to: 880, wave: 'square', volume: 0.07 }],
  last: [{ at: 0, seconds: 0.22, from: 1320, to: 1320, wave: 'square', volume: 0.09 }],
  timeUp: [
    { at: 0, seconds: 0.18, from: 440, to: 330, wave: 'sawtooth', volume: 0.09 },
    { at: 0.2, seconds: 0.3, from: 330, to: 196, wave: 'sawtooth', volume: 0.09 },
  ],
  win: [523.25, 659.25, 783.99, 1046.5].map((frequency, at) => ({
    at: at * 0.12,
    seconds: 0.18,
    from: frequency,
    to: frequency,
    wave: 'sine' as const,
    volume: 0.2,
  })),
};

/** How long an effect waits for the one before it, so a push is heard before the fall it caused. */
const GAP = 0.1;

export interface Sound {
  /** Plays the effects one after the other. */
  play(effects: readonly Effect[]): void;
}

export function createSound(doc: Document): Sound {
  let context: AudioContext | null = null;

  function audio(): AudioContext | null {
    if (context) return context;
    const Context = doc.defaultView?.AudioContext;
    if (!Context) return null;
    try {
      context = new Context();
    } catch {
      return null;
    }
    return context;
  }

  return {
    play(effects) {
      const ctx = audio();
      if (!ctx) return;
      try {
        void ctx.resume();
        let start = ctx.currentTime;
        for (const effect of effects) {
          const notes = NOTES[effect];
          for (const note of notes) {
            const oscillator = ctx.createOscillator();
            const gain = ctx.createGain();
            oscillator.type = note.wave;
            const at = start + note.at;
            oscillator.frequency.setValueAtTime(note.from, at);
            if (note.to !== note.from) {
              oscillator.frequency.exponentialRampToValueAtTime(note.to, at + note.seconds);
            }
            gain.gain.setValueAtTime(note.volume, at);
            gain.gain.exponentialRampToValueAtTime(0.0001, at + note.seconds);
            oscillator.connect(gain);
            gain.connect(ctx.destination);
            oscillator.start(at);
            oscillator.stop(at + note.seconds);
          }
          const last = notes.at(-1);
          start += (last ? last.at + last.seconds : 0) + GAP;
        }
      } catch {
        // A browser that refuses sound must never break the game.
      }
    },
  };
}
