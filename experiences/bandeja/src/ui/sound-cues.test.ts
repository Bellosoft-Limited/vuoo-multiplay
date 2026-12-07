import { describe, expect, it } from 'vitest';

import type { BandejaPublicState } from '../contracts.js';
import { countdownCues, cueStateOf, musicFor, type CueState } from './sound-cues.js';

const state = (overrides: Partial<BandejaPublicState>) =>
  ({ phase: 'lobby', tick: 0, phaseEndTick: null, ...overrides }) as BandejaPublicState;

describe('bandeja sound cues', () => {
  it('reads the number a countdown shows, at the start and on resuming', () => {
    expect(cueStateOf(state({ phase: 'countdown', tick: 100, phaseEndTick: 280 }))).toEqual({
      phase: 'countdown',
      counting: 3,
    });
    expect(cueStateOf(state({ phase: 'paused', tick: 250, phaseEndTick: 280 })).counting).toBe(1);
    expect(
      cueStateOf(state({ phase: 'paused', tick: 250, phaseEndTick: null })).counting,
    ).toBeNull();
    expect(
      cueStateOf(state({ phase: 'results', tick: 250, phaseEndTick: 800 })).counting,
    ).toBeNull();
  });

  it('beeps once per number and says "Go!" when play starts after a countdown', () => {
    const at = (phase: CueState['phase'], counting: number | null): CueState => ({
      phase,
      counting,
    });
    expect(countdownCues(null, at('countdown', 3))).toEqual(['countdown']);
    expect(countdownCues(at('countdown', 3), at('countdown', 3))).toEqual([]);
    expect(countdownCues(at('countdown', 3), at('countdown', 2))).toEqual(['countdown']);
    expect(countdownCues(at('countdown', 1), at('playing', null))).toEqual(['go']);
    expect(countdownCues(at('paused', 1), at('playing', null))).toEqual(['go']);
    // A screen opened mid-match, or play going on, says nothing.
    expect(countdownCues(null, at('playing', null))).toEqual([]);
    expect(countdownCues(at('playing', null), at('playing', null))).toEqual([]);
    // A countdown cancelled back to the lobby is not a start.
    expect(countdownCues(at('countdown', 2), at('lobby', null))).toEqual([]);
  });

  it('plays the lobby loop, the match loop while playing, and silence otherwise', () => {
    expect(musicFor('lobby')).toBe('lobby');
    expect(musicFor('playing')).toBe('match');
    expect(['countdown', 'paused', 'results'].map((phase) => musicFor(phase as 'paused'))).toEqual([
      'none',
      'none',
      'none',
    ]);
  });
});
