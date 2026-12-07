// When the big screen plays what (GDD §7, "Sound"), from the public states it receives: pure, so it is unit-tested
// without audio. Points, lost balls and a completed panel come from the events; the countdowns and the music from the
// phase.
import { TICKS_PER_SECOND, type BandejaPublicState, type MatchPhase } from '../contracts.js';
import type { Cue, MusicMode } from './sound-board.js';

/** What the cues depend on in a state. */
export interface CueState {
  readonly phase: MatchPhase;
  /** The number a countdown shows (3, 2, 1), at the start or on resuming; `null` when none runs. */
  readonly counting: number | null;
}

export function cueStateOf(state: BandejaPublicState): CueState {
  const runs =
    state.phaseEndTick !== null && (state.phase === 'countdown' || state.phase === 'paused');
  const counting = runs
    ? Math.max(1, Math.ceil(((state.phaseEndTick ?? 0) - state.tick) / TICKS_PER_SECOND))
    : null;
  return { phase: state.phase, counting };
}

/** A beep for each number of a countdown, and "Go!" when play starts or resumes after one. */
export function countdownCues(previous: CueState | null, next: CueState): Cue[] {
  if (next.counting !== null) return next.counting === previous?.counting ? [] : ['countdown'];
  const counted = previous !== null && previous.counting !== null;
  return counted && next.phase === 'playing' ? ['go'] : [];
}

/** The easy-going loop in the lobby, the livelier one during play; silence for countdowns, pauses and results. */
export function musicFor(phase: MatchPhase): MusicMode {
  if (phase === 'lobby') return 'lobby';
  return phase === 'playing' ? 'match' : 'none';
}
