// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSound } from './sound.js';

/** A Web Audio stand-in that records each oscillator it starts, with the frequency it starts at. */
function fakeAudio() {
  const started: { type: string; from: number; at: number }[] = [];
  class FakeContext {
    currentTime = 10;
    destination = {};
    resume = vi.fn(() => Promise.resolve());
    createGain() {
      return {
        gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
      };
    }
    createOscillator() {
      const note = { type: 'sine', from: 0, at: 0 };
      return {
        set type(value: string) {
          note.type = value;
        },
        frequency: {
          setValueAtTime: (value: number) => {
            note.from = value;
          },
          exponentialRampToValueAtTime: vi.fn(),
        },
        connect: vi.fn(),
        start: (at: number) => {
          note.at = at;
          started.push(note);
        },
        stop: vi.fn(),
      };
    }
  }
  Object.defineProperty(window, 'AudioContext', { value: FakeContext, configurable: true });
  return started;
}

afterEach(() => {
  Reflect.deleteProperty(window, 'AudioContext');
});

describe('sound', () => {
  it('plays one note for an insert, a push or a fall', () => {
    const started = fakeAudio();
    const sound = createSound(document);
    sound.play(['insert']);
    sound.play(['push']);
    sound.play(['fall']);
    expect(started.map((note) => note.type)).toEqual(['sine', 'triangle', 'square']);
  });

  it('plays a short tick and a longer, higher last note for the countdown', () => {
    const started = fakeAudio();
    const sound = createSound(document);
    sound.play(['tick']);
    sound.play(['last']);
    expect(started).toHaveLength(2);
    expect(started[1]?.from).toBeGreaterThan(started[0]?.from ?? 0);
  });

  it('plays two falling notes when the time is up', () => {
    const started = fakeAudio();
    createSound(document).play(['timeUp']);
    expect(started.map((note) => note.type)).toEqual(['sawtooth', 'sawtooth']);
    expect(started[1]?.from).toBeLessThan(started[0]?.from ?? 0);
  });

  it('plays four rising notes for a win', () => {
    const started = fakeAudio();
    createSound(document).play(['win']);
    expect(started).toHaveLength(4);
    expect(started.map((note) => note.from)).toEqual(
      [...started.map((note) => note.from)].sort((a, b) => a - b),
    );
  });

  it('plays the effects of a move one after the other', () => {
    const started = fakeAudio();
    createSound(document).play(['push', 'fall']);
    expect(started).toHaveLength(2);
    expect(started[1]?.at).toBeGreaterThan(started[0]?.at ?? 0);
  });

  it('does nothing, and does not fail, without Web Audio', () => {
    expect(() => {
      createSound(document).play(['insert', 'win']);
    }).not.toThrow();
  });

  it('does not fail when the browser refuses the sound', () => {
    const Broken = vi.fn(function broken() {
      throw new Error('blocked');
    });
    Object.defineProperty(window, 'AudioContext', { value: Broken, configurable: true });
    expect(() => {
      createSound(document).play(['insert']);
    }).not.toThrow();
  });
});
