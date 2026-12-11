import { describe, expect, it } from 'vitest';

import { TICKS_PER_SECOND } from '../contracts.js';
import {
  changeStage,
  closedHoles,
  connectParticipant,
  currentStage,
  COUNTDOWN_TICKS,
  createMatch,
  disconnectParticipant,
  endMatch,
  isRefusal,
  removeParticipant,
  RESULTS_TICKS,
  RESUME_TICKS,
  setLevel,
  setReady,
  startMatch,
  stepMatch,
  ticksToMs,
  type Match,
  type MatchEvent,
  type MatchSettings,
} from './match.js';
import type { PanelSpec } from './panel.js';
import {
  BAR_MIN,
  heightForLevel,
  INPUT_TICKS,
  levelForHeight,
  SPAWN_DELAY_TICKS,
} from './physics.js';

/**
 * Two targets straight above the centre, where every ball appears: lifting the bar level carries the ball into
 * target 1 (hole 0), then target 2 (hole 1). Hole 2 is a trap off to the side.
 */
const stacked: PanelSpec = {
  holeRadius: 30,
  holes: [
    [500, 400],
    [500, 700],
    [200, 550],
  ],
  targets: [0, 1],
};

/** A trap straight above the centre; the only target is elsewhere. */
const trapAbove: PanelSpec = {
  holeRadius: 30,
  holes: [
    [500, 400],
    [800, 700],
  ],
  targets: [1],
};

/** One target far off to the side: the ball stays where it appears while the bar goes up level. */
const clearAbove: PanelSpec = { holeRadius: 30, holes: [[100, 1100]], targets: [0] };

/** Match settings with one stage, `panel`; tests of the stages pass their own `stages`. */
type TestSettings = Partial<MatchSettings> & { panel?: PanelSpec };

const settings = ({ panel = stacked, ...overrides }: TestSettings = {}): MatchSettings => ({
  stages: [{ name: 'custom', panel }],
  start: 0,
  durationSec: 90,
  speed: 1,
  openSides: false,
  ...overrides,
});

const ana = { participantId: 'ana', nickname: 'Ana' };
const bruno = { participantId: 'bruno', nickname: 'Bruno' };

function seated(overrides: TestSettings = {}): Match {
  const match = createMatch(settings(overrides));
  connectParticipant(match, ana);
  connectParticipant(match, bruno);
  return match;
}

function run(match: Match, ticks: number): MatchEvent[] {
  const events: MatchEvent[] = [];
  for (let i = 0; i < ticks; i += 1) events.push(...stepMatch(match));
  return events;
}

/** Steps until an event of `kind` (at most `max` steps); returns every event so far. */
function runUntil(match: Match, kind: MatchEvent['kind'], max = 5000): MatchEvent[] {
  const events: MatchEvent[] = [];
  for (let i = 0; i < max; i += 1) {
    events.push(...stepMatch(match));
    if (events.some((event) => event.kind === kind)) return events;
  }
  throw new Error(`no ${kind} in ${String(max)} steps`);
}

let seq = 0;
function lift(match: Match, left: number, right = left): void {
  seq += 1;
  expect(setLevel(match, 'ana', left, seq)).toBeNull();
  expect(setLevel(match, 'bruno', right, seq)).toBeNull();
}

/** Seated pair, started by the host, past the countdown: playing. */
function playing(overrides: TestSettings = {}): Match {
  const match = seated(overrides);
  startMatch(match);
  run(match, COUNTDOWN_TICKS);
  expect(match.phase).toBe('playing');
  return match;
}

describe('seats', () => {
  it('gives the first player the left end and the second the right end; nobody else gets one', () => {
    const match = seated();
    connectParticipant(match, { participantId: 'caio', nickname: 'Caio' });
    expect(match.seats.left).toMatchObject({ participantId: 'ana', online: true });
    expect(match.seats.right).toMatchObject({ participantId: 'bruno', online: true });
    expect(setLevel(match, 'caio', 10, 1)).toEqual({ refused: 'no seat' });
  });

  it('keeps the side across a reconnection', () => {
    const match = seated();
    disconnectParticipant(match, 'ana');
    connectParticipant(match, { participantId: 'bruno2', nickname: 'Other' });
    connectParticipant(match, { participantId: 'ana', nickname: 'Ana B' });
    expect(match.seats.left).toMatchObject({
      participantId: 'ana',
      nickname: 'Ana B',
      online: true,
    });
  });

  it('frees the side when its player leaves, for the next to join', () => {
    const match = seated();
    removeParticipant(match, 'ana');
    expect(match.seats.left).toBeNull();
    connectParticipant(match, { participantId: 'caio', nickname: 'Caio' });
    expect(match.seats.left?.participantId).toBe('caio');
  });
});

describe('starting a match', () => {
  it('waits for the host when both players are ready, and clears Ready when the match starts', () => {
    const match = seated();
    expect(setReady(match, 'ana', true)).toEqual([]);
    expect(setReady(match, 'bruno', true)).toEqual([]);
    expect(match.phase).toBe('lobby');
    expect(startMatch(match)).toEqual([
      { kind: 'matchStarted', matchId: 1, left: 'ana', right: 'bruno' },
    ]);
    expect(match.phase).toBe('countdown');
    expect(match.seats.left?.ready).toBe(false);
    expect(match.seats.right?.ready).toBe(false);
  });

  it('lets a player take Ready back in the lobby', () => {
    const match = seated();
    setReady(match, 'ana', true);
    setReady(match, 'ana', false);
    expect(match.seats.left?.ready).toBe(false);
  });

  it('keeps Ready through a drop, and a player back does not start the match', () => {
    const match = seated();
    setReady(match, 'ana', true);
    setReady(match, 'bruno', true);
    disconnectParticipant(match, 'ana');
    expect(match.seats.left?.ready).toBe(true);
    expect(connectParticipant(match, ana)).toEqual([]);
    expect(match.phase).toBe('lobby');
  });

  it('starts from the host action without Ready, only with both players seated and connected', () => {
    const alone = createMatch(settings());
    connectParticipant(alone, ana);
    expect(startMatch(alone)).toEqual({ refused: 'both players must be seated and connected' });
    const offline = seated();
    disconnectParticipant(offline, 'bruno');
    expect(isRefusal(startMatch(offline))).toBe(true);
    const match = seated();
    expect(startMatch(match)).toMatchObject([{ kind: 'matchStarted', matchId: 1 }]);
    expect(isRefusal(startMatch(match))).toBe(true);
  });

  it('refuses Ready outside the lobby or without a seat', () => {
    const match = seated();
    expect(setReady(match, 'caio', true)).toEqual({ refused: 'no seat' });
    startMatch(match);
    expect(setReady(match, 'ana', true)).toEqual({ refused: 'not in the lobby' });
  });
});

describe('countdown and go', () => {
  it('keeps the ends at the bottom during the countdown and applies the stored levels from go', () => {
    const match = seated();
    startMatch(match);
    lift(match, 1000);
    run(match, COUNTDOWN_TICKS - 1);
    expect(match.phase).toBe('countdown');
    expect(match.bar).toEqual({ left: BAR_MIN, right: BAR_MIN });
    expect(match.ball).toBeNull();
    run(match, 1);
    expect(match.phase).toBe('playing');
    expect(match.ball).toMatchObject({ x: 500, v: 0, protectedPit: null });
    run(match, 1);
    expect(match.bar.left).toBeGreaterThan(BAR_MIN);
  });

  it('starts every match from zero levels', () => {
    const match = playing();
    lift(match, 700);
    endMatch(match);
    startMatch(match);
    expect(match.seats.left).toMatchObject({ level: 0, catchUp: 0 });
    run(match, COUNTDOWN_TICKS + 10);
    expect(match.bar).toEqual({ left: BAR_MIN, right: BAR_MIN });
  });
});

describe('scoring', () => {
  it('scores the lit target, lights the next, and finishes when the last one is scored', () => {
    const match = playing();
    lift(match, 1000);
    const first = runUntil(match, 'targetScored');
    expect(first).toEqual([
      expect.objectContaining({ kind: 'targetScored', matchId: 1, target: 0, hole: 0 }),
    ]);
    expect(match.score).toBe(1);
    expect(match.target).toBe(1);
    // The new ball appears under the scored hole, which is closed now, and the bar carries it on.
    expect(match.ball).toMatchObject({ x: 500, protectedPit: null });

    const rest = runUntil(match, 'matchFinished');
    const elapsed = match.elapsedTicks;
    expect(rest).toEqual([
      expect.objectContaining({ kind: 'targetScored', target: 1, hole: 1 }),
      {
        kind: 'matchFinished',
        matchId: 1,
        score: 2,
        targetsScored: 2,
        targetsTotal: 2,
        bombs: 0,
        completed: true,
        remainingMs: ticksToMs(90 * TICKS_PER_SECOND - elapsed),
        lastScoreMs: ticksToMs(elapsed),
      },
    ]);
    expect(match.phase).toBe('results');
    expect(match.result).toMatchObject({ completed: true, score: 2 });
    expect(match.leaderboard.entries).toMatchObject([
      {
        matchId: 1,
        pair: 1,
        left: { nickname: 'Ana' },
        right: { nickname: 'Bruno' },
        completed: true,
      },
    ]);
  });

  it('brings the new ball back under the scored hole, which no longer catches it', () => {
    const offCentre: PanelSpec = {
      holeRadius: 30,
      holes: [
        [200, 400],
        [800, 700],
      ],
      targets: [0, 1],
    };
    const match = playing({ panel: offCentre });
    // A level bar with the ball's centre right on hole 0 (the centre is 24 above the bar).
    const height = 400 - 24;
    lift(match, levelForHeight(height));
    match.bar = { left: height, right: height };
    match.ball = { x: 200, v: 0, protectedPit: null, graceTicks: 0 };
    expect(run(match, 1)).toEqual([expect.objectContaining({ kind: 'targetScored', hole: 0 })]);
    expect(match.ball).toMatchObject({ x: 200, v: 0, protectedPit: null });
    expect(closedHoles(match)).toEqual([0]);
    expect(run(match, 2 * TICKS_PER_SECOND)).toEqual([]);
    // The flat bar holds the ball still over the closed hole.
    expect(Math.round(match.ball.x)).toBe(200);
  });

  it('ends when the clock runs out, with no remaining time recorded', () => {
    const match = playing({ durationSec: 30 });
    const events = run(match, 30 * TICKS_PER_SECOND);
    expect(events).toEqual([
      {
        kind: 'matchFinished',
        matchId: 1,
        score: 0,
        targetsScored: 0,
        targetsTotal: 2,
        bombs: 0,
        completed: false,
        remainingMs: null,
        lastScoreMs: null,
      },
    ]);
  });

  it('returns to the lobby after the results, with the bar at the bottom and the pair still seated', () => {
    const match = playing({ durationSec: 30 });
    run(match, 30 * TICKS_PER_SECOND);
    run(match, RESULTS_TICKS - 1);
    expect(match.phase).toBe('results');
    run(match, 1);
    expect(match.phase).toBe('lobby');
    expect(match.result).toBeNull();
    expect(match.bar).toEqual({ left: BAR_MIN, right: BAR_MIN });
    expect(match.seats.left?.participantId).toBe('ana');
  });
});

describe('lost balls', () => {
  it('loses the ball in a trap and brings a new one only once both ends are down for a moment', () => {
    const match = playing({ panel: trapAbove });
    lift(match, 1000);
    expect(runUntil(match, 'ballLost')).toEqual([
      expect.objectContaining({ kind: 'ballLost', cause: 'hole', hole: 0 }),
    ]);
    expect(match.ball).toBeNull();
    expect(match.lostHole).toBe(0);
    expect(match.target).toBe(0);
    run(match, 30);
    expect(match.ball).toBeNull();

    lift(match, 0);
    let steps = 0;
    while (match.ball === null && steps < 500) {
      stepMatch(match);
      steps += 1;
    }
    expect(match.ball).toMatchObject({ x: 500, protectedPit: null });
    expect(match.lostHole).toBeNull();
    expect(match.bar.left).toBe(BAR_MIN);
    expect(match.target).toBe(0);
  });

  it('restarts the wait when an end goes up before the new ball appears', () => {
    const match = playing({ panel: trapAbove });
    lift(match, 1000);
    runUntil(match, 'ballLost');
    lift(match, 0);
    while ((match.lostDownTicks ?? 0) === 0) stepMatch(match);
    // The left end leaves the bottom zone (120) after about 9 steps, well inside the delay.
    lift(match, 1000, 0);
    run(match, 15);
    expect(match.ball).toBeNull();
    expect(match.lostDownTicks).toBe(0);
    lift(match, 0);
    run(match, 20 + SPAWN_DELAY_TICKS);
    expect(match.ball).not.toBeNull();
  });

  it('loses the ball off an end with open sides', () => {
    const match = playing({ openSides: true });
    lift(match, 0, 270);
    expect(runUntil(match, 'ballLost')).toEqual([
      expect.objectContaining({ kind: 'ballLost', cause: 'side', hole: null }),
    ]);
    expect(match.lostHole).toBeNull();
  });
});

describe('obstacles', () => {
  /** Target 1 straight above the centre, a bomb right above it and target 2 off to the side. */
  const bombAbove: PanelSpec = {
    holeRadius: 30,
    holes: [
      [500, 400],
      [850, 1000],
    ],
    targets: [0, 1],
    bombs: [[500, 700]],
  };

  it('a bomb takes the ball and a point, never below zero', () => {
    const match = playing({ panel: bombAbove });
    lift(match, 1000);
    expect(runUntil(match, 'ballLost')).toEqual([
      expect.objectContaining({ kind: 'targetScored', hole: 0 }),
      expect.objectContaining({ kind: 'ballLost', cause: 'bomb', hole: 0, penalty: 1 }),
    ]);
    expect(match).toMatchObject({ score: 0, target: 1, bombs: 1, lostCause: 'bomb', lostHole: 0 });

    // A new ball at the centre, carried straight into the bomb again: no point left to take.
    lift(match, 0);
    while (match.ball === null) stepMatch(match);
    lift(match, 1000);
    expect(runUntil(match, 'ballLost')).toEqual([
      expect.objectContaining({ kind: 'ballLost', cause: 'bomb', hole: 0, penalty: 0 }),
    ]);
    expect(match).toMatchObject({ score: 0, target: 1, bombs: 2 });
  });

  it('a moving hole takes the ball as a trap', () => {
    const panel: PanelSpec = {
      holeRadius: 30,
      holes: [[850, 1000]],
      targets: [0],
      movers: [[600, 300, 700]],
    };
    const match = playing({ panel });
    // The bar holds the ball's centre (24 above the bar) on the track until the hole slides under it.
    lift(match, levelForHeight(600 - 24));
    expect(runUntil(match, 'ballLost')).toEqual([
      expect.objectContaining({ kind: 'ballLost', cause: 'mover', hole: 0, penalty: 0 }),
    ]);
    expect(match.elapsedTicks).toBeGreaterThan(TICKS_PER_SECOND);
    expect(match.lostCause).toBe('mover');
  });

  it('records the targets and bombs of the match apart from the points', () => {
    const match = playing({ panel: bombAbove, durationSec: 30 });
    lift(match, 1000);
    runUntil(match, 'ballLost');
    expect(runUntil(match, 'matchFinished')).toEqual([
      expect.objectContaining({ score: 0, targetsScored: 1, targetsTotal: 2, bombs: 1 }),
    ]);
  });
});

describe('pauses', () => {
  it('freezes the clock and the bar while a player is offline and resumes after a countdown', () => {
    const match = playing();
    lift(match, 1000);
    run(match, 3);
    const bar = { ...match.bar };
    const elapsed = match.elapsedTicks;
    expect(disconnectParticipant(match, 'bruno')).toEqual([]);
    expect(match.phase).toBe('paused');
    run(match, 300);
    expect(match.bar).toEqual(bar);
    expect(match.elapsedTicks).toBe(elapsed);

    connectParticipant(match, bruno);
    run(match, RESUME_TICKS - 1);
    expect(match.phase).toBe('paused');
    run(match, 1);
    expect(match.phase).toBe('playing');
    run(match, 1);
    expect(match.elapsedTicks).toBe(elapsed + 1);
    expect(match.bar.left).toBeGreaterThan(bar.left);
  });

  it('waits for both players, and a drop during the resume countdown waits again', () => {
    const match = playing();
    disconnectParticipant(match, 'ana');
    disconnectParticipant(match, 'bruno');
    connectParticipant(match, ana);
    expect(match.phaseEndTick).toBeNull();
    connectParticipant(match, bruno);
    run(match, RESUME_TICKS - 10);
    disconnectParticipant(match, 'ana');
    run(match, 100);
    expect(match.phase).toBe('paused');
    expect(match.phaseEndTick).toBeNull();
  });

  it('cancels a countdown when a player drops', () => {
    const match = seated();
    startMatch(match);
    expect(disconnectParticipant(match, 'ana')).toEqual([
      { kind: 'matchDiscarded', matchId: 1, reason: 'disconnected' },
    ]);
    expect(match.phase).toBe('lobby');
  });
});

describe('discarded matches', () => {
  it('discards the match when a player leaves, without results or a leaderboard entry', () => {
    const match = playing();
    expect(removeParticipant(match, 'ana')).toEqual([
      { kind: 'matchDiscarded', matchId: 1, reason: 'left' },
    ]);
    expect(match.phase).toBe('lobby');
    expect(match.seats.left).toBeNull();
    expect(match.leaderboard.entries).toEqual([]);
  });

  it('discards from the host action during countdown, play or pause, and refuses it otherwise', () => {
    const match = seated();
    expect(isRefusal(endMatch(match))).toBe(true);
    startMatch(match);
    expect(endMatch(match)).toEqual([{ kind: 'matchDiscarded', matchId: 1, reason: 'host' }]);
    const paused = playing();
    disconnectParticipant(paused, 'ana');
    expect(endMatch(paused)).toMatchObject([{ reason: 'host' }]);
    const results = playing({ durationSec: 30 });
    run(results, 30 * TICKS_PER_SECOND);
    expect(isRefusal(endMatch(results))).toBe(true);
  });

  it('anonymizes the leaderboard when a player leaves after a match', () => {
    const match = playing({ durationSec: 30 });
    run(match, 30 * TICKS_PER_SECOND);
    removeParticipant(match, 'bruno');
    expect(match.leaderboard.entries).toMatchObject([
      { pair: 1, left: { participantId: null, nickname: '' }, right: { participantId: null } },
    ]);
  });
});

describe('stages', () => {
  /** One target above the centre: lifting the bar completes it. */
  const single: PanelSpec = { holeRadius: 30, holes: [[500, 400]], targets: [0] };
  const three = (): TestSettings => ({
    stages: [
      { name: 'warmup', panel: single },
      { name: 'stroll', panel: stacked },
      { name: 'zigzag', panel: trapAbove },
    ],
    start: 1,
  });

  it('starts on the room panel and moves through the stages from the lobby, never past the ends', () => {
    const match = seated(three());
    expect(currentStage(match).name).toBe('stroll');
    expect(changeStage(match, 1)).toEqual([]);
    expect(currentStage(match).name).toBe('zigzag');
    expect(changeStage(match, 1)).toEqual({ refused: 'no next panel' });
    changeStage(match, -1);
    changeStage(match, -1);
    expect(currentStage(match).name).toBe('warmup');
    expect(changeStage(match, -1)).toEqual({ refused: 'no previous panel' });
  });

  it('is refused during a match', () => {
    const match = playing(three());
    expect(changeStage(match, 1)).toEqual({ refused: 'a match is in progress' });
    expect(currentStage(match).name).toBe('stroll');
  });

  it('closes the results into the lobby of the next panel, and records the stage of each match', () => {
    const match = playing({ ...three(), start: 0 });
    lift(match, 1000);
    runUntil(match, 'matchFinished');
    expect(match.phase).toBe('results');
    expect(changeStage(match, 1)).toEqual([]);
    expect(match.phase).toBe('lobby');
    expect(match.result).toBeNull();
    expect(currentStage(match).name).toBe('stroll');
    expect(match.leaderboard.entries).toMatchObject([
      { panel: 'warmup', completed: true, targetsTotal: 1 },
    ]);
  });

  it('goes back to the room panel when a player of the pair leaves, so the next pair starts there', () => {
    const match = seated(three());
    changeStage(match, 1);
    removeParticipant(match, 'caio');
    expect(currentStage(match).name).toBe('zigzag');
    removeParticipant(match, 'bruno');
    expect(currentStage(match).name).toBe('stroll');
  });
});

describe('setLevel', () => {
  it('is refused outside a match and ignores sends that are not newer', () => {
    const match = seated();
    expect(setLevel(match, 'ana', 500, 1)).toEqual({ refused: 'no match in progress' });
    startMatch(match);
    expect(setLevel(match, 'ana', 500, 5)).toBeNull();
    expect(setLevel(match, 'ana', 900, 4)).toBeNull();
    expect(setLevel(match, 'ana', 900, 5)).toBeNull();
    expect(match.seats.left?.level).toBe(500);
    expect(setLevel(match, 'ana', 2000, 6)).toBeNull();
    expect(match.seats.left?.level).toBe(1000);
  });

  it('brings the end to a new level by the time the next one is due, moving every step', () => {
    const match = playing({ panel: clearAbove });
    lift(match, 500);
    const heights: number[] = [];
    for (let i = 0; i < INPUT_TICKS; i += 1) {
      run(match, 1);
      heights.push(match.bar.left);
    }
    expect(heights.at(-1)).toBeCloseTo(heightForLevel(500));
    const moves = heights.map((height, i) => height - (heights[i - 1] ?? BAR_MIN));
    for (const move of moves)
      expect(move).toBeCloseTo((heightForLevel(500) - BAR_MIN) / INPUT_TICKS);
  });

  it('spreads a level that arrives mid-way from where the end is then', () => {
    const match = playing({ panel: clearAbove });
    lift(match, 500);
    run(match, 3);
    const from = match.bar.left;
    lift(match, 1000);
    expect(match.seats.left?.catchUp).toBeCloseTo((heightForLevel(1000) - from) / INPUT_TICKS);
    run(match, INPUT_TICKS - 1);
    expect(match.bar.left).toBeLessThan(heightForLevel(1000));
    run(match, 1);
    expect(match.bar.left).toBeCloseTo(heightForLevel(1000));
  });

  it('counts again from a reconnected phone', () => {
    const match = seated();
    startMatch(match);
    setLevel(match, 'ana', 500, 50);
    disconnectParticipant(match, 'ana');
    connectParticipant(match, ana);
    startMatch(match);
    expect(setLevel(match, 'ana', 300, 1)).toBeNull();
    expect(match.seats.left?.level).toBe(300);
  });
});
