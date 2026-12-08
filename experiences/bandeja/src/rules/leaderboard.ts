// The room leaderboard (GDD §8): one entry per finished match, for the room session. Pure.
import { stageOf, type PanelName } from '../contracts.js';
//
// Pairs are numbered in the order they first appear, so every entry of the same two players shows the same "Pair N".
// When a player leaves the room, the entries of their pairs lose both ids and nicknames (ADR-0012: a departed player
// is removed from the public state) and keep their numbers.

export interface LeaderboardPlayer {
  /** `null` once the pair is anonymized. */
  participantId: string | null;
  /** Empty once the pair is anonymized. */
  nickname: string;
}

export interface LeaderboardEntry {
  matchId: number;
  pair: number;
  left: LeaderboardPlayer;
  right: LeaderboardPlayer;
  /** The panel the match was played on. */
  panel: PanelName;
  /** Points: targets scored minus the points bombs took. */
  score: number;
  targetsScored: number;
  targetsTotal: number;
  /** Every target scored before the clock reached zero. */
  completed: boolean;
  /** Clock left when the pair completed the panel; `null` when it did not. */
  remainingTicks: number | null;
  /** Match time of the last point; `null` with no point. */
  lastScoreTicks: number | null;
}

export interface Leaderboard {
  entries: LeaderboardEntry[];
  /** Pair number by the two participant ids (`pairKey`); forgotten when one of them leaves. */
  pairs: Map<string, number>;
  nextPair: number;
}

export interface FinishedMatch {
  matchId: number;
  left: { participantId: string; nickname: string };
  right: { participantId: string; nickname: string };
  panel: PanelName;
  score: number;
  targetsScored: number;
  targetsTotal: number;
  completed: boolean;
  remainingTicks: number | null;
  lastScoreTicks: number | null;
}

export function createLeaderboard(): Leaderboard {
  return { entries: [], pairs: new Map(), nextPair: 1 };
}

/** The same key for the same two players, whatever their sides. */
function pairKey(a: string, b: string): string {
  return [a, b].sort().join('\n');
}

export function recordMatch(board: Leaderboard, match: FinishedMatch): LeaderboardEntry {
  const key = pairKey(match.left.participantId, match.right.participantId);
  let pair = board.pairs.get(key);
  if (pair === undefined) {
    pair = board.nextPair;
    board.nextPair += 1;
    board.pairs.set(key, pair);
  }
  const entry: LeaderboardEntry = {
    ...match,
    left: { ...match.left },
    right: { ...match.right },
    pair,
  };
  board.entries.push(entry);
  return entry;
}

/** A player left the room: their pairs' entries keep the numbers, without who played them. */
export function forgetParticipant(board: Leaderboard, participantId: string): void {
  for (const entry of board.entries) {
    if (entry.left.participantId === participantId || entry.right.participantId === participantId) {
      entry.left = { participantId: null, nickname: '' };
      entry.right = { participantId: null, nickname: '' };
    }
  }
  for (const key of [...board.pairs.keys()]) {
    if (key.split('\n').includes(participantId)) board.pairs.delete(key);
  }
}

/**
 * GDD §8: the higher stage first (the pair that climbed further); on the same stage, completed matches first; then more points (bombs take points, so two completed matches may differ); equal
 * points, more remaining time for completed matches and the earlier last point for the others. Remaining ties keep
 * the order the matches were played.
 */
export function compareEntries(a: LeaderboardEntry, b: LeaderboardEntry): number {
  const byStage = stageOf(b.panel) - stageOf(a.panel);
  if (byStage !== 0) return byStage;
  if (a.completed !== b.completed) return a.completed ? -1 : 1;
  if (a.score !== b.score) return b.score - a.score;
  if (a.completed && b.completed) {
    const byRemaining = (b.remainingTicks ?? 0) - (a.remainingTicks ?? 0);
    if (byRemaining !== 0) return byRemaining;
  }
  // The earlier last point first, when both have one.
  if (
    a.lastScoreTicks !== null &&
    b.lastScoreTicks !== null &&
    a.lastScoreTicks !== b.lastScoreTicks
  ) {
    return a.lastScoreTicks - b.lastScoreTicks;
  }
  return a.matchId - b.matchId;
}

export function rankedEntries(board: Leaderboard): LeaderboardEntry[] {
  return [...board.entries].sort(compareEntries);
}
