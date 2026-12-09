// Pure model of the phone: which screen to show (GDD §7) from the snapshot. The private state is the source of
// truth for the player; the public state only fills in what the private one does not carry.
import type { ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';

import {
  TICKS_PER_SECOND,
  type DeslotCause,
  type PowerUp,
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
  | 'dnf'
  /** Last across the line on a lap of an elimination race (GDD §15): watching the rest. */
  | 'out'
  /** The final standings of a cup (GDD §14). */
  | 'podium';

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
  /** Elimination mode: the lap the car went out on. */
  readonly outLap: number | null;
  /** Throttle input is live (countdown, racing, off the track). */
  readonly throttleLive: boolean;
  readonly raceId: number;
  readonly reconnecting: boolean;
  /** Countdown seconds left (3, 2, 1), or 0 at and after "go". */
  readonly countdownSeconds: number;
  /** While off the track: what put the car there. */
  readonly offCause: DeslotCause | null;
  /** Power-up held (GDD §13). */
  readonly powerUp: PowerUp | null;
  /** The power-up button can be tapped now: racing, on the track, holding one, and a banana has a car ahead. */
  readonly powerUpReady: boolean;
  /** A banana held while nobody is ahead: the button says why it waits. */
  readonly noTarget: boolean;
  /** Whole seconds left of an active shield or boost; 0 when none. */
  readonly shieldSeconds: number;
  readonly boostSeconds: number;
  /** In a cup: the round (from 1) of the rounds, and the player's place in the standings. */
  readonly cup: { round: number; rounds: number; position: number; points: number } | null;
  /** Cup points the race just finished gave the player, while its results are up; `null` outside a cup. */
  readonly roundPoints: number | null;
}

type Snapshot = ExperienceUiSnapshot<SuperautoramaPublicState, SuperautoramaPrivateState>;

function screenOf(state: SuperautoramaPrivateState): PhoneScreen {
  if (state.phase === 'podium' && state.cup) return 'podium';
  if (state.lane === null) return 'full';
  if (state.phase === 'lobby' || state.phase === 'podium') return 'lobby';
  if (!state.inRace) return 'nextRace';
  if (state.status === 'out') return 'out';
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
      outLap: null,
      throttleLive: false,
      raceId: shared?.raceId ?? 0,
      reconnecting,
      countdownSeconds: 0,
      offCause: null,
      powerUp: null,
      powerUpReady: false,
      noTarget: false,
      shieldSeconds: 0,
      boostSeconds: 0,
      cup: null,
      roundPoints: null,
    };
  }
  const screen = screenOf(state);
  const goTick = shared?.goTick ?? null;
  const ticksLeft = goTick !== null && shared ? goTick - shared.tick : 0;
  const seconds = (ticks: number) => Math.ceil(Math.max(0, ticks) / TICKS_PER_SECOND);
  // The leader has nobody ahead; a car behind only finished cars is refused by the server, which keeps the banana.
  const noTarget = state.powerUp === 'banana' && state.position === 1;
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
    outLap: state.outLap,
    throttleLive: screen === 'countdown' || screen === 'racing' || screen === 'off',
    raceId: state.raceId,
    reconnecting,
    countdownSeconds: ticksLeft > 0 ? Math.ceil(ticksLeft / TICKS_PER_SECOND) : 0,
    offCause: screen === 'off' ? state.offCause : null,
    powerUp: state.powerUp,
    powerUpReady: screen === 'racing' && state.powerUp !== null && !noTarget,
    noTarget,
    shieldSeconds: seconds(state.shieldTicks),
    boostSeconds: seconds(state.boostTicks),
    cup: state.cup ? { ...state.cup, round: state.cup.round + 1 } : null,
    roundPoints: state.result?.points ?? null,
  };
}
