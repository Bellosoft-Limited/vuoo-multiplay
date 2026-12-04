// Pure model of the phone: which screen to show (GDD §7) from the snapshot. The private state is the source of
// truth for the player; the public state only fills in what the private one does not carry.
import type { ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';

import {
  TICKS_PER_SECOND,
  type RacePhase,
  type SuperautoramaPrivateState,
  type SuperautoramaPublicState,
} from '../contracts.js';

export type PhoneScreen =
  /** No private state yet (joining, or a host without a seat). */
  | 'connecting'
  | 'host'
  /** In the lobby with a lane. */
  | 'lobby'
  /** Track full: waiting for a lane. */
  | 'full'
  /** A lane, but a race is on without this player's car: waits for the next one. */
  | 'nextRace'
  | 'countdown'
  | 'racing'
  | 'off'
  | 'finished'
  | 'dnf';

export interface PhoneView {
  readonly screen: PhoneScreen;
  readonly phase: RacePhase | null;
  readonly lane: number | null;
  readonly waitingPosition: number | null;
  /** Lap being driven, from 1, capped at `laps`. */
  readonly lap: number;
  readonly laps: number;
  readonly position: number | null;
  readonly penaltyMs: number;
  readonly raceMs: number | null;
  readonly bestLapMs: number | null;
  /** Throttle input is live (countdown, racing, off the track). */
  readonly throttleLive: boolean;
  readonly raceId: number;
  readonly reconnecting: boolean;
  /** Countdown seconds left (3, 2, 1), or 0 at and after "go". */
  readonly countdownSeconds: number;
}

type Snapshot = ExperienceUiSnapshot<SuperautoramaPublicState, SuperautoramaPrivateState>;

function screenOf(state: SuperautoramaPrivateState): PhoneScreen {
  if (state.lane === null) return 'full';
  if (state.phase === 'lobby') return 'lobby';
  if (!state.inRace) return 'nextRace';
  if (state.phase === 'results') {
    if (state.result) return state.result.raceMs === null ? 'dnf' : 'finished';
    return state.status === 'fin' ? 'finished' : 'dnf';
  }
  if (state.status === 'fin') return 'finished';
  if (state.status === 'dnf') return 'dnf';
  if (state.status === 'off') return 'off';
  return state.phase === 'countdown' ? 'countdown' : 'racing';
}

export function phoneViewOf(snapshot: Snapshot, isHost: boolean): PhoneView {
  const state = snapshot.privateState;
  const shared = snapshot.publicState;
  const reconnecting = snapshot.connection === 'reconnecting';
  if (!state) {
    return {
      screen: isHost ? 'host' : 'connecting',
      phase: shared?.phase ?? null,
      lane: null,
      waitingPosition: null,
      lap: 0,
      laps: shared?.laps ?? 0,
      position: null,
      penaltyMs: 0,
      raceMs: null,
      bestLapMs: null,
      throttleLive: false,
      raceId: shared?.raceId ?? 0,
      reconnecting,
      countdownSeconds: 0,
    };
  }
  const screen = screenOf(state);
  const goTick = shared?.goTick ?? null;
  const ticksLeft = goTick !== null && shared ? goTick - shared.tick : 0;
  return {
    screen,
    phase: state.phase,
    lane: state.lane,
    waitingPosition: state.waitingPosition,
    lap: Math.min(state.lap + 1, Math.max(state.laps, 1)),
    laps: state.laps,
    position: state.result?.position ?? state.position,
    penaltyMs: Math.max(0, (state.penaltyTicks * 1000) / TICKS_PER_SECOND),
    raceMs: state.result?.raceMs ?? null,
    bestLapMs: state.result?.bestLapMs ?? null,
    throttleLive: screen === 'countdown' || screen === 'racing' || screen === 'off',
    raceId: state.raceId,
    reconnecting,
    countdownSeconds: ticksLeft > 0 ? Math.ceil(ticksLeft / TICKS_PER_SECOND) : 0,
  };
}
