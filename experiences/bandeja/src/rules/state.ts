// What the match looks like on the wire (GDD §10): the public state every screen draws from, the private state of
// each phone, and the experience event of each rule event. Pure.
import {
  BANDEJA_EVENTS,
  LEADERBOARD_SIZE,
  type BandejaPrivateState,
  type BandejaPublicState,
  type ResultWire,
} from '../contracts.js';
import { rankedEntries } from './leaderboard.js';
import {
  currentPanel,
  currentStage,
  remainingTicks,
  sideOf,
  ticksToMs,
  type Match,
  type MatchEvent,
} from './match.js';
import { ballCentre } from './physics.js';

const msOrNull = (ticks: number | null) => (ticks === null ? null : ticksToMs(ticks));

function resultOf(match: Match): ResultWire | null {
  const { result } = match;
  if (match.phase !== 'results' || !result) return null;
  return {
    matchId: result.matchId,
    score: result.score,
    targetsScored: result.targetsScored,
    targetsTotal: result.targetsTotal,
    bombs: result.bombs,
    completed: result.completed,
    remainingMs: msOrNull(result.remainingTicks),
    lastScoreMs: msOrNull(result.lastScoreTicks),
  };
}

export function publicStateOf(match: Match): BandejaPublicState {
  const { ball, bar, seats } = match;
  const centre = ball ? ballCentre(bar, ball.x) : null;
  const lowerBar = match.phase === 'playing' && ball === null && match.lostDownTicks !== null;
  const seat = (side: 'left' | 'right') => {
    const current = seats[side];
    return current
      ? {
          participantId: current.participantId,
          nickname: current.nickname,
          online: current.online,
          ready: current.ready,
        }
      : null;
  };
  return {
    phase: match.phase,
    matchId: match.matchId,
    tick: match.tick,
    phaseEndTick: match.phaseEndTick,
    remainingMs: ticksToMs(remainingTicks(match)),
    panel: currentStage(match).name,
    seats: { left: seat('left'), right: seat('right') },
    bar: { left: Math.round(bar.left), right: Math.round(bar.right), atLimit: match.atLimit },
    ball:
      ball && centre
        ? {
            x: Math.round(centre.x),
            y: Math.round(centre.y),
            graceEndTick: ball.protectedPit === null ? null : match.tick + ball.graceTicks,
          }
        : null,
    lowerBar,
    lostCause: lowerBar ? match.lostCause : null,
    lostHole: lowerBar ? match.lostHole : null,
    target: match.target,
    score: match.score,
    elapsedTicks: match.elapsedTicks,
    targetsTotal: currentPanel(match).targets.length,
    result: resultOf(match),
    leaderboard: rankedEntries(match.leaderboard)
      .slice(0, LEADERBOARD_SIZE)
      .map((entry) => ({
        matchId: entry.matchId,
        pair: entry.pair,
        left: entry.left.nickname,
        right: entry.right.nickname,
        panel: entry.panel,
        score: entry.score,
        targetsScored: entry.targetsScored,
        targetsTotal: entry.targetsTotal,
        completed: entry.completed,
        remainingMs: msOrNull(entry.remainingTicks),
      })),
  };
}

/** The private state of one phone: enough to resume after a reload. */
export function privateStateOf(match: Match, participantId: string): BandejaPrivateState {
  const side = sideOf(match, participantId);
  return {
    side,
    phase: match.phase,
    matchId: match.matchId,
    ready: side ? (match.seats[side]?.ready ?? false) : false,
  };
}

/** The experience event of a rule event: its type is `BANDEJA_EVENTS[kind]`, its payload the rest. */
export function toExperienceEvent(event: MatchEvent): { type: string; payload: unknown } {
  const { kind, ...payload } = event;
  return { type: BANDEJA_EVENTS[kind], payload };
}
