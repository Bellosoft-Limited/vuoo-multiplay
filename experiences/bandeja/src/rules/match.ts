// The match state machine (GDD §2, §3, §5, §8): seats and sides, ready, the stage (panel) the host picks, lobby →
// countdown → playing ⇄ paused → results → lobby, scoring, lost balls, the end rules and the room leaderboard. Pure: time is the integer step counter
// `tick` (60 per second), advanced only by `stepMatch`; the server adapter owns the clock, publishing and errors.
import {
  LEVEL_MAX,
  TICKS_PER_SECOND,
  type LossCause,
  type MatchPhase,
  type PanelName,
  type Side,
} from '../contracts.js';
import {
  createLeaderboard,
  forgetParticipant,
  recordMatch,
  type Leaderboard,
} from './leaderboard.js';
import type { PanelSpec } from './panel.js';
import {
  bottomBar,
  catchUpStep,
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

/** One stage of the room: a panel, without obstacles unless the room turns them on (`playedPanel`). */
export interface MatchStage {
  name: PanelName;
  panel: PanelSpec;
}

/** The part of the room configuration the match needs. */
export interface MatchSettings {
  /** The stages the host moves through, in order (`stagesOf`); at least one. */
  stages: readonly MatchStage[];
  /** Index in `stages` of the room's own panel: where the room, and every new pair, starts. */
  start: number;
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
  /** Distance per step that brings this end to `level` by the time the next level is due (`catchUpStep`). */
  catchUp: number;
}

export interface MatchResult {
  matchId: number;
  score: number;
  targetsScored: number;
  targetsTotal: number;
  bombs: number;
  completed: boolean;
  remainingTicks: number | null;
  lastScoreTicks: number | null;
}

export interface Match {
  readonly settings: MatchSettings;
  /** Index in `settings.stages` of the panel played now. */
  stage: number;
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
  /** What took the lost ball, while it waits; `null` when no ball is lost. */
  lostCause: LossCause | null;
  /**
   * The index of what took the lost ball in the panel's `holes`, `bombs` or `movers` (by `lostCause`), while it
   * waits; `null` when it went off a side or no ball is lost.
   */
  lostHole: number | null;
  /** Index into the panel's `targets` of the lit target: also how many targets the pair scored. */
  target: number;
  /** Points: targets scored minus the points bombs took (GDD §6, "Obstacles"). */
  score: number;
  /** Bombs the ball fell into this match. */
  bombs: number;
  /** Match time: steps played since "go", paused time excluded. */
  elapsedTicks: number;
  lastScoreTicks: number | null;
  /** The last finished match, while its results are up. */
  result: MatchResult | null;
  leaderboard: Leaderboard;
}

export type DiscardReason = 'host' | 'left' | 'disconnected';
export type { LossCause };

/** What the screens are told about; the adapter publishes each as an experience event (GDD §10). */
export type MatchEvent =
  | { kind: 'matchStarted'; matchId: number; left: string; right: string }
  | { kind: 'targetScored'; matchId: number; target: number; hole: number; elapsedMs: number }
  | {
      kind: 'ballLost';
      matchId: number;
      cause: LossCause;
      hole: number | null;
      penalty: number;
      elapsedMs: number;
    }
  | {
      kind: 'matchFinished';
      matchId: number;
      score: number;
      targetsScored: number;
      targetsTotal: number;
      bombs: number;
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
    stage: settings.start,
    phase: 'lobby',
    matchId: 0,
    tick: 0,
    phaseEndTick: null,
    seats: { left: null, right: null },
    bar: bottomBar(),
    atLimit: false,
    ball: null,
    lostDownTicks: null,
    lostCause: null,
    lostHole: null,
    target: 0,
    score: 0,
    bombs: 0,
    elapsedTicks: 0,
    lastScoreTicks: null,
    result: null,
    leaderboard: createLeaderboard(),
  };
}

/** The stage played now. */
export function currentStage(match: Match): MatchStage {
  const stage = match.settings.stages[match.stage];
  if (!stage) throw new Error('match without a stage');
  return stage;
}

/** The panel played now. */
export function currentPanel(match: Match): PanelSpec {
  return currentStage(match).panel;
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
  match.lostCause = null;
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
  match.lostCause = null;
  match.lostHole = null;
  match.target = 0;
  match.score = 0;
  match.bombs = 0;
  match.elapsedTicks = 0;
  match.lastScoreTicks = null;
  match.result = null;
  // Every pair starts from the same position: ends locked at the bottom, levels from zero (GDD §3).
  for (const seat of [seats.left, seats.right]) {
    seat.ready = false;
    seat.level = 0;
    seat.catchUp = 0;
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

/**
 * A participant joined or came back: the same side as before, or the free side (left first). A player back during a
 * pause starts the resume countdown.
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
    return [];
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
    catchUp: 0,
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

/**
 * A participant left the room: the seat frees, a match in progress is discarded, the leaderboard forgets them. The
 * pair is broken, so the room goes back to its own panel: the next pair starts from there (GDD §3, "Stages").
 */
export function removeParticipant(match: Match, participantId: string): MatchEvent[] {
  const side = sideOf(match, participantId);
  forgetParticipant(match.leaderboard, participantId);
  if (!side) return [];
  match.seats[side] = null;
  match.stage = match.settings.start;
  return inProgress(match) ? discard(match, 'left') : [];
}

/** Ready toggle of a phone, in the lobby: it tells the host the player is set; only the host starts a match. */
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
  return [];
}

/** Host action Start match: from the lobby, with both players seated and connected (Ready is not required). */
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
 * Host actions Previous panel and Next panel (GDD §3, "Stages"): in the lobby or over the results, which they close.
 * Refused during a match and past the first or the last stage.
 */
export function changeStage(match: Match, step: -1 | 1): MatchEvent[] | MatchRefusal {
  if (inProgress(match)) return { refused: 'a match is in progress' };
  const stage = match.stage + step;
  if (stage < 0 || stage >= match.settings.stages.length) {
    return { refused: step < 0 ? 'no previous panel' : 'no next panel' };
  }
  match.stage = stage;
  if (match.phase === 'results') toLobby(match);
  return [];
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
  if (!side || !seat) return { refused: 'no seat' };
  if (!inProgress(match)) return { refused: 'no match in progress' };
  if (seq <= seat.seq) return null;
  seat.seq = seq;
  seat.level = Math.min(LEVEL_MAX, Math.max(0, level));
  seat.catchUp = catchUpStep(match.bar[side], heightForLevel(seat.level));
  return null;
}

function finish(match: Match, completed: boolean): MatchEvent[] {
  const seats = seatsOf(match);
  const result: MatchResult = {
    matchId: match.matchId,
    score: match.score,
    targetsScored: match.target,
    targetsTotal: currentPanel(match).targets.length,
    bombs: match.bombs,
    completed,
    remainingTicks: completed ? remainingTicks(match) : null,
    lastScoreTicks: match.lastScoreTicks,
  };
  if (seats) {
    recordMatch(match.leaderboard, {
      ...result,
      panel: currentStage(match).name,
      left: { participantId: seats.left.participantId, nickname: seats.left.nickname },
      right: { participantId: seats.right.participantId, nickname: seats.right.nickname },
    });
  }
  match.result = result;
  match.phase = 'results';
  match.phaseEndTick = match.tick + RESULTS_TICKS;
  match.ball = null;
  match.lostDownTicks = null;
  match.lostCause = null;
  match.lostHole = null;
  return [
    {
      kind: 'matchFinished',
      matchId: result.matchId,
      score: result.score,
      targetsScored: result.targetsScored,
      targetsTotal: result.targetsTotal,
      bombs: result.bombs,
      completed,
      remainingMs: result.remainingTicks === null ? null : ticksToMs(result.remainingTicks),
      lastScoreMs: result.lastScoreTicks === null ? null : ticksToMs(result.lastScoreTicks),
    },
  ];
}

/** The targets already scored: closed, so the ball rolls over them (GDD §5). */
export function closedHoles(match: Match): number[] {
  return currentPanel(match).targets.slice(0, match.target);
}

/** The ball is lost; a bomb also takes a point while the pair has one (GDD §6, "Obstacles"). */
function loseBall(match: Match, cause: LossCause, hole: number | null): MatchEvent {
  const penalty = cause === 'bomb' && match.score > 0 ? 1 : 0;
  if (cause === 'bomb') match.bombs += 1;
  match.score -= penalty;
  match.ball = null;
  match.lostDownTicks = 0;
  match.lostCause = cause;
  match.lostHole = hole;
  return {
    kind: 'ballLost',
    matchId: match.matchId,
    cause,
    hole,
    penalty,
    elapsedMs: ticksToMs(match.elapsedTicks),
  };
}

function stepPlaying(match: Match): MatchEvent[] {
  const { speed, openSides } = match.settings;
  const panel = currentPanel(match);
  const events: MatchEvent[] = [];
  match.elapsedTicks += 1;

  const before = match.bar;
  const target = {
    left: heightForLevel(match.seats.left?.level ?? 0),
    right: heightForLevel(match.seats.right?.level ?? 0),
  };
  const catchUp = {
    left: match.seats.left?.catchUp ?? 0,
    right: match.seats.right?.catchUp ?? 0,
  };
  const next = stepBar(before, target, speed, catchUp);
  match.bar = { left: next.left, right: next.right };
  match.atLimit = next.atLimit;

  if (match.ball) {
    const outcome = stepBall(match.ball, before, match.bar, {
      panel,
      speed,
      openSides,
      closed: closedHoles(match),
      elapsedTicks: match.elapsedTicks,
    });
    if (outcome.kind === 'offSide') {
      events.push(loseBall(match, 'side', null));
    } else if (
      outcome.kind === 'fell' &&
      outcome.pit.kind === 'hole' &&
      outcome.pit.index === panel.targets[match.target]
    ) {
      const hole = outcome.pit.index;
      match.score += 1;
      match.lastScoreTicks = match.elapsedTicks;
      events.push({
        kind: 'targetScored',
        matchId: match.matchId,
        target: match.target,
        hole,
        elapsedMs: ticksToMs(match.elapsedTicks),
      });
      match.target += 1;
      if (match.target >= panel.targets.length) return [...events, ...finish(match, true)];
      // The new ball appears on the bar under the hole just scored, which is now closed.
      const [holeX] = panel.holes[hole] ?? [];
      match.ball = spawnBall(panel, match.bar, holeX, closedHoles(match));
    } else if (outcome.kind === 'fell') {
      events.push(loseBall(match, outcome.pit.kind, outcome.pit.index));
    }
  } else if (isBarDown(match.bar)) {
    match.lostDownTicks = (match.lostDownTicks ?? 0) + 1;
    if (match.lostDownTicks >= SPAWN_DELAY_TICKS) {
      match.ball = spawnBall(panel, match.bar);
      match.lostDownTicks = null;
      match.lostCause = null;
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
        match.ball = spawnBall(currentPanel(match), match.bar);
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
