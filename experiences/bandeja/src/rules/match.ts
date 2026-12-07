// The match state machine (GDD §2, §3, §5, §8): seats and sides, ready, lobby → countdown → playing ⇄ paused →
// results → lobby, scoring, lost balls, the end rules and the room leaderboard. Pure: time is the integer step counter
// `tick` (60 per second), advanced only by `stepMatch`; the server adapter owns the clock, publishing and errors.
import { LEVEL_MAX, TICKS_PER_SECOND, type MatchPhase, type Side } from '../contracts.js';
import {
  createLeaderboard,
  forgetParticipant,
  recordMatch,
  type Leaderboard,
} from './leaderboard.js';
import type { PanelSpec } from './panel.js';
import {
  bottomBar,
  heightForLevel,
  isBarDown,
  spawnBall,
  SPAWN_DELAY_TICKS,
  stepBall,
  stepBar,
  type Ball,
  type Bar,
} from './physics.js';

/** Countdown 3-2-1-go before a match. */
export const COUNTDOWN_TICKS = 3 * TICKS_PER_SECOND;
/** Countdown before play resumes after a pause. */
export const RESUME_TICKS = 3 * TICKS_PER_SECOND;
/** How long the results stay up before the lobby returns. */
export const RESULTS_TICKS = 10 * TICKS_PER_SECOND;

export type { MatchPhase, Side };
export const SIDES: readonly Side[] = ['left', 'right'];

/** The part of the room configuration the match needs. */
export interface MatchSettings {
  panel: PanelSpec;
  durationSec: number;
  speed: number;
  openSides: boolean;
}

export interface Seat {
  participantId: string;
  /** Kept up to date on every connection. */
  nickname: string;
  online: boolean;
  ready: boolean;
  /** Last level the phone asked for, 0..`LEVEL_MAX`. */
  level: number;
  /** Highest level `seq` accepted from this phone; reset when it reconnects (a reloaded phone counts again). */
  seq: number;
}

export interface MatchResult {
  matchId: number;
  score: number;
  targetsTotal: number;
  completed: boolean;
  remainingTicks: number | null;
  lastScoreTicks: number | null;
}

export interface Match {
  readonly settings: MatchSettings;
  phase: MatchPhase;
  /** Increases with every countdown; the first match is 1. */
  matchId: number;
  /** Steps simulated by this room; only advances outside the lobby. */
  tick: number;
  /** End of the countdown, of the resume countdown or of the results; `null` otherwise (and while a pause waits). */
  phaseEndTick: number | null;
  seats: Record<Side, Seat | null>;
  bar: Bar;
  /** The ends are `MAX_TILT` apart after the last step. */
  atLimit: boolean;
  /** `null` before "go", after the match, and while a lost ball waits for the bar to come down. */
  ball: Ball | null;
  /** Steps both ends have been down while a lost ball waits; `null` when no ball is lost. */
  lostDownTicks: number | null;
  /** The trap that took the lost ball, while it waits; `null` when it went off a side or no ball is lost. */
  lostHole: number | null;
  /** Index into the panel's `targets` of the lit target. */
  target: number;
  score: number;
  /** Match time: steps played since "go", paused time excluded. */
  elapsedTicks: number;
  lastScoreTicks: number | null;
  /** The last finished match, while its results are up. */
  result: MatchResult | null;
  leaderboard: Leaderboard;
}

export type DiscardReason = 'host' | 'left' | 'disconnected';
export type LossCause = 'hole' | 'side';

/** What the screens are told about; the adapter publishes each as an experience event (GDD §10). */
export type MatchEvent =
  | { kind: 'matchStarted'; matchId: number; left: string; right: string }
  | { kind: 'targetScored'; matchId: number; target: number; hole: number; elapsedMs: number }
  | {
      kind: 'ballLost';
      matchId: number;
      cause: LossCause;
      hole: number | null;
      elapsedMs: number;
    }
  | {
      kind: 'matchFinished';
      matchId: number;
      score: number;
      targetsTotal: number;
      completed: boolean;
      remainingMs: number | null;
      lastScoreMs: number | null;
    }
  | { kind: 'matchDiscarded'; matchId: number; reason: DiscardReason };

/** A command the match refuses now (`COMMAND_NOT_ALLOWED`). */
export interface MatchRefusal {
  refused: string;
}

export function isRefusal(value: MatchEvent[] | MatchRefusal): value is MatchRefusal {
  return !Array.isArray(value);
}

export function ticksToMs(ticks: number): number {
  return Math.round((ticks * 1000) / TICKS_PER_SECOND);
}

export function createMatch(settings: MatchSettings): Match {
  return {
    settings,
    phase: 'lobby',
    matchId: 0,
    tick: 0,
    phaseEndTick: null,
    seats: { left: null, right: null },
    bar: bottomBar(),
    atLimit: false,
    ball: null,
    lostDownTicks: null,
    lostHole: null,
    target: 0,
    score: 0,
    elapsedTicks: 0,
    lastScoreTicks: null,
    result: null,
    leaderboard: createLeaderboard(),
  };
}

export function durationTicks(match: Match): number {
  return match.settings.durationSec * TICKS_PER_SECOND;
}

/** Clock left in the match. */
export function remainingTicks(match: Match): number {
  return Math.max(0, durationTicks(match) - match.elapsedTicks);
}

export function sideOf(match: Match, participantId: string): Side | null {
  return SIDES.find((side) => match.seats[side]?.participantId === participantId) ?? null;
}

const inProgress = (match: Match) =>
  match.phase === 'countdown' || match.phase === 'playing' || match.phase === 'paused';

/** Both sides taken by connected players. */
function pairPresent(match: Match): boolean {
  return SIDES.every((side) => match.seats[side]?.online === true);
}

function seatsOf(match: Match): { left: Seat; right: Seat } | null {
  const { left, right } = match.seats;
  return left && right ? { left, right } : null;
}

function toLobby(match: Match): void {
  match.phase = 'lobby';
  match.phaseEndTick = null;
  match.bar = bottomBar();
  match.atLimit = false;
  match.ball = null;
  match.lostDownTicks = null;
  match.lostHole = null;
  match.result = null;
  for (const side of SIDES) {
    const seat = match.seats[side];
    if (seat) seat.ready = false;
  }
}

function beginCountdown(match: Match): MatchEvent[] {
  const seats = seatsOf(match);
  if (!seats) return [];
  match.matchId += 1;
  match.phase = 'countdown';
  match.phaseEndTick = match.tick + COUNTDOWN_TICKS;
  match.bar = bottomBar();
  match.atLimit = false;
  match.ball = null;
  match.lostDownTicks = null;
  match.lostHole = null;
  match.target = 0;
  match.score = 0;
  match.elapsedTicks = 0;
  match.lastScoreTicks = null;
  match.result = null;
  // Every pair starts from the same position: ends locked at the bottom, levels from zero (GDD §3).
  for (const seat of [seats.left, seats.right]) {
    seat.ready = false;
    seat.level = 0;
  }
  return [
    {
      kind: 'matchStarted',
      matchId: match.matchId,
      left: seats.left.participantId,
      right: seats.right.participantId,
    },
  ];
}

function discard(match: Match, reason: DiscardReason): MatchEvent[] {
  const { matchId } = match;
  toLobby(match);
  return [{ kind: 'matchDiscarded', matchId, reason }];
}

/** Both seated players connected and ready, in the lobby: the countdown starts. */
function bothReady(match: Match): boolean {
  return (
    match.phase === 'lobby' &&
    pairPresent(match) &&
    SIDES.every((side) => match.seats[side]?.ready === true)
  );
}

/**
 * A participant joined or came back: the same side as before, or the free side (left first). A player back in the
 * lobby with both ready starts the countdown; back during a pause, the resume countdown.
 */
export function connectParticipant(
  match: Match,
  participant: { participantId: string; nickname: string },
): MatchEvent[] {
  const side = sideOf(match, participant.participantId);
  if (side) {
    const seat = match.seats[side];
    if (!seat) return [];
    seat.online = true;
    seat.nickname = participant.nickname;
    seat.seq = -1;
    if (match.phase === 'paused' && pairPresent(match)) {
      match.phaseEndTick = match.tick + RESUME_TICKS;
    }
    return bothReady(match) ? beginCountdown(match) : [];
  }
  const free = SIDES.find((candidate) => match.seats[candidate] === null);
  if (!free) return [];
  match.seats[free] = {
    participantId: participant.participantId,
    nickname: participant.nickname,
    online: true,
    ready: false,
    level: 0,
    seq: -1,
  };
  return [];
}

/**
 * A participant's connection dropped; they keep the seat and their Ready (the private state survives a reconnection).
 * A countdown is cancelled; play pauses until both are back (GDD §3).
 */
export function disconnectParticipant(match: Match, participantId: string): MatchEvent[] {
  const side = sideOf(match, participantId);
  const seat = side ? match.seats[side] : null;
  if (!seat) return [];
  seat.online = false;
  switch (match.phase) {
    case 'countdown':
      return discard(match, 'disconnected');
    case 'playing':
    case 'paused':
      match.phase = 'paused';
      match.phaseEndTick = null;
      return [];
    case 'lobby':
    case 'results':
      return [];
  }
}

/** A participant left the room: the seat frees, a match in progress is discarded, the leaderboard forgets them. */
export function removeParticipant(match: Match, participantId: string): MatchEvent[] {
  const side = sideOf(match, participantId);
  forgetParticipant(match.leaderboard, participantId);
  if (!side) return [];
  match.seats[side] = null;
  return inProgress(match) ? discard(match, 'left') : [];
}

/** Ready toggle of a phone, in the lobby; the countdown starts when both connected players are ready. */
export function setReady(
  match: Match,
  participantId: string,
  ready: boolean,
): MatchEvent[] | MatchRefusal {
  const side = sideOf(match, participantId);
  const seat = side ? match.seats[side] : null;
  if (!seat) return { refused: 'no seat' };
  if (match.phase !== 'lobby') return { refused: 'not in the lobby' };
  seat.ready = ready;
  return bothReady(match) ? beginCountdown(match) : [];
}

/** Host action Start match: from the lobby, without waiting for Ready, with both players seated and connected. */
export function startMatch(match: Match): MatchEvent[] | MatchRefusal {
  if (match.phase !== 'lobby') return { refused: 'not in the lobby' };
  if (!pairPresent(match)) return { refused: 'both players must be seated and connected' };
  return beginCountdown(match);
}

/** Host action End match: discards the match in progress (GDD §3). */
export function endMatch(match: Match): MatchEvent[] | MatchRefusal {
  if (!inProgress(match)) return { refused: 'no match in progress' };
  return discard(match, 'host');
}

/**
 * The height a phone asks for. Accepted during the countdown, play and pauses (it applies when the bar may move);
 * a `seq` not newer than the last one is ignored, so out-of-order and duplicate sends change nothing.
 */
export function setLevel(
  match: Match,
  participantId: string,
  level: number,
  seq: number,
): MatchRefusal | null {
  const side = sideOf(match, participantId);
  const seat = side ? match.seats[side] : null;
  if (!seat) return { refused: 'no seat' };
  if (!inProgress(match)) return { refused: 'no match in progress' };
  if (seq <= seat.seq) return null;
  seat.seq = seq;
  seat.level = Math.min(LEVEL_MAX, Math.max(0, level));
  return null;
}

function finish(match: Match, completed: boolean): MatchEvent[] {
  const seats = seatsOf(match);
  const result: MatchResult = {
    matchId: match.matchId,
    score: match.score,
    targetsTotal: match.settings.panel.targets.length,
    completed,
    remainingTicks: completed ? remainingTicks(match) : null,
    lastScoreTicks: match.lastScoreTicks,
  };
  if (seats) {
    recordMatch(match.leaderboard, {
      ...result,
      left: { participantId: seats.left.participantId, nickname: seats.left.nickname },
      right: { participantId: seats.right.participantId, nickname: seats.right.nickname },
    });
  }
  match.result = result;
  match.phase = 'results';
  match.phaseEndTick = match.tick + RESULTS_TICKS;
  match.ball = null;
  match.lostDownTicks = null;
  match.lostHole = null;
  return [
    {
      kind: 'matchFinished',
      matchId: result.matchId,
      score: result.score,
      targetsTotal: result.targetsTotal,
      completed,
      remainingMs: result.remainingTicks === null ? null : ticksToMs(result.remainingTicks),
      lastScoreMs: result.lastScoreTicks === null ? null : ticksToMs(result.lastScoreTicks),
    },
  ];
}

/** The targets already scored: closed, so the ball rolls over them (GDD §5). */
export function closedHoles(match: Match): number[] {
  return match.settings.panel.targets.slice(0, match.target);
}

function loseBall(match: Match, cause: LossCause, hole: number | null): MatchEvent {
  match.ball = null;
  match.lostDownTicks = 0;
  match.lostHole = hole;
  return {
    kind: 'ballLost',
    matchId: match.matchId,
    cause,
    hole,
    elapsedMs: ticksToMs(match.elapsedTicks),
  };
}

function stepPlaying(match: Match): MatchEvent[] {
  const { panel, speed, openSides } = match.settings;
  const events: MatchEvent[] = [];
  match.elapsedTicks += 1;

  const before = match.bar;
  const target = {
    left: heightForLevel(match.seats.left?.level ?? 0),
    right: heightForLevel(match.seats.right?.level ?? 0),
  };
  const next = stepBar(before, target, speed);
  match.bar = { left: next.left, right: next.right };
  match.atLimit = next.atLimit;

  if (match.ball) {
    const outcome = stepBall(match.ball, before, match.bar, {
      panel,
      speed,
      openSides,
      closed: closedHoles(match),
    });
    if (outcome.kind === 'offSide') {
      events.push(loseBall(match, 'side', null));
    } else if (outcome.kind === 'fell' && outcome.hole === panel.targets[match.target]) {
      match.score += 1;
      match.lastScoreTicks = match.elapsedTicks;
      events.push({
        kind: 'targetScored',
        matchId: match.matchId,
        target: match.target,
        hole: outcome.hole,
        elapsedMs: ticksToMs(match.elapsedTicks),
      });
      match.target += 1;
      if (match.target >= panel.targets.length) return [...events, ...finish(match, true)];
      // The new ball appears on the bar under the hole just scored, which is now closed.
      const [holeX] = panel.holes[outcome.hole] ?? [];
      match.ball = spawnBall(panel, match.bar, holeX, closedHoles(match));
    } else if (outcome.kind === 'fell') {
      events.push(loseBall(match, 'hole', outcome.hole));
    }
  } else if (isBarDown(match.bar)) {
    match.lostDownTicks = (match.lostDownTicks ?? 0) + 1;
    if (match.lostDownTicks >= SPAWN_DELAY_TICKS) {
      match.ball = spawnBall(panel, match.bar);
      match.lostDownTicks = null;
      match.lostHole = null;
    }
  } else {
    match.lostDownTicks = 0;
  }

  if (match.elapsedTicks >= durationTicks(match)) events.push(...finish(match, false));
  return events;
}

/** Advances the match by one step. */
export function stepMatch(match: Match): MatchEvent[] {
  if (match.phase === 'lobby') return [];
  match.tick += 1;
  switch (match.phase) {
    case 'countdown':
      if (match.phaseEndTick !== null && match.tick >= match.phaseEndTick) {
        match.phase = 'playing';
        match.phaseEndTick = null;
        match.ball = spawnBall(match.settings.panel, match.bar);
      }
      return [];
    case 'paused':
      if (match.phaseEndTick !== null && match.tick >= match.phaseEndTick) {
        match.phase = 'playing';
        match.phaseEndTick = null;
      }
      return [];
    case 'results':
      if (match.phaseEndTick !== null && match.tick >= match.phaseEndTick) toLobby(match);
      return [];
    case 'playing':
      return stepPlaying(match);
  }
}
