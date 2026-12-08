// Pure model of the phone (GDD §7): which screen to show from the snapshot. The private state says who the player is;
// the public state carries the match (partner, clock, score, the real height of the player's end, the result).
import type { ExperienceUiSnapshot } from '@vuoo/experience-sdk/client';

import {
  TICKS_PER_SECOND,
  type BandejaPrivateState,
  type BandejaPublicState,
  type LossCause,
  type MatchPhase,
  type ResultWire,
  type Side,
} from '../contracts.js';
import { levelForHeight } from '../rules/physics.js';

export type PhoneScreen =
  /** No private state yet. */
  | 'connecting'
  /** The room owner's phone without a seat: host actions are in the room settings. */
  | 'host'
  /** Both ends are taken by others. */
  | 'noSeat'
  /** In the lobby, alone. */
  | 'alone'
  /** In the lobby with a partner: the Ready toggle. */
  | 'lobby'
  | 'countdown'
  | 'playing'
  /** Waiting for a partner who dropped, or counting down to resume. */
  | 'paused'
  | 'results';

export interface PartnerView {
  nickname: string;
  online: boolean;
  ready: boolean;
}

export interface PhoneView {
  readonly screen: PhoneScreen;
  readonly phase: MatchPhase | null;
  readonly side: Side | null;
  readonly matchId: number;
  readonly ready: boolean;
  readonly partner: PartnerView | null;
  /** The slider sends levels: countdown, play and pauses (stored by the server until the bar may move). */
  readonly sliderLive: boolean;
  /** Real height of the player's end, as a level 0..`LEVEL_MAX`; `null` without a seat. */
  readonly endLevel: number | null;
  /** The ends are at the tilt limit. */
  readonly atLimit: boolean;
  /** Whole seconds left of the countdown or of the resume countdown; 0 otherwise. */
  readonly countdownSeconds: number;
  readonly score: number;
  readonly targetsTotal: number;
  readonly remainingMs: number;
  /** A lost ball waits for both ends to come down. */
  readonly lowerBar: boolean;
  /** Why: it fell into a trap, a bomb or a moving hole, or off a side. */
  readonly lostIn: LossCause;
  readonly result: ResultWire | null;
  readonly reconnecting: boolean;
}

type Snapshot = ExperienceUiSnapshot<BandejaPublicState, BandejaPrivateState>;

const otherSide = (side: Side): Side => (side === 'left' ? 'right' : 'left');

function screenOf(state: BandejaPrivateState, partner: PartnerView | null): PhoneScreen {
  if (state.side === null) return 'noSeat';
  if (state.phase === 'lobby') return partner ? 'lobby' : 'alone';
  return state.phase;
}

export function phoneViewOf(snapshot: Snapshot, isHost: boolean): PhoneView {
  const state = snapshot.privateState;
  const shared = snapshot.publicState;
  const side = state?.side ?? null;
  const partnerSeat = side && shared ? shared.seats[otherSide(side)] : null;
  const partner = partnerSeat
    ? { nickname: partnerSeat.nickname, online: partnerSeat.online, ready: partnerSeat.ready }
    : null;
  const screen: PhoneScreen = state ? screenOf(state, partner) : isHost ? 'host' : 'connecting';
  const ticksLeft =
    shared && shared.phaseEndTick !== null ? Math.max(0, shared.phaseEndTick - shared.tick) : 0;
  const counting = screen === 'countdown' || screen === 'paused';
  return {
    screen,
    phase: state?.phase ?? shared?.phase ?? null,
    side,
    matchId: state?.matchId ?? shared?.matchId ?? 0,
    ready: state?.ready ?? false,
    partner,
    sliderLive: screen === 'countdown' || screen === 'playing' || screen === 'paused',
    endLevel: side && shared ? levelForHeight(shared.bar[side]) : null,
    atLimit: shared?.bar.atLimit ?? false,
    countdownSeconds: counting ? Math.ceil(ticksLeft / TICKS_PER_SECOND) : 0,
    score: shared?.score ?? 0,
    targetsTotal: shared?.targetsTotal ?? 0,
    remainingMs: shared?.remainingMs ?? 0,
    lowerBar: shared?.lowerBar ?? false,
    lostIn: shared?.lostCause ?? 'side',
    result: screen === 'results' ? (shared?.result ?? null) : null,
    reconnecting: snapshot.connection === 'reconnecting',
  };
}
