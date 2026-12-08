// Solution replays for the built-in levels (GDD §6, O2): each level is played to a clear with the real rules and one
// heart each, so the intended walkthrough works without a single death. A small closed-loop pilot drives both
// characters by pressing buttons only (it never edits the world), following the plan written per level below; the
// button script it records then replays to the same clear through `runScript`, as the phones would send it.
import { describe, expect, it } from 'vitest';

import { BODY_H, BODY_W, BUTTONS, ELEMENTS, type Element } from '../../contracts.js';
import { COUNTDOWN_STEPS, startLevel, type Game } from '../game.js';
import { FRICTION } from '../physics.js';
import { holdButtons, runScript, seatedGame, type ScriptStep } from '../test-support.js';
import { BUILT_IN_LEVEL_IDS, BUILT_IN_LEVELS } from './index.js';

// ---------------------------------------------------------------------------------------------------------------
// Pilot.

interface View {
  game: Game;
  me: Element;
  /** The buttons this player held in the previous step (a press needs them released first). */
  held: number;
}

/** One step of a move: the buttons to hold, or `null` once the move is over (the next move then runs at once). */
type Move = (view: View) => number | null;

const character = (game: Game, element: Element) => game.world.characters[element];
const centreX = (game: Game, element: Element) => character(game, element).x + BODY_W / 2;
const feetY = (game: Game, element: Element) => character(game, element).y + BODY_H;
const POSITION_TOLERANCE = 0.1;

/** Left or right towards `x`, or nothing when close enough or when coasting gets there. */
function steerTo(game: Game, me: Element, x: number): number {
  const { vx } = character(game, me);
  const offset = x - centreX(game, me);
  const coasting = (vx * vx) / (2 * FRICTION);
  if (Math.abs(offset) < POSITION_TOLERANCE) return 0;
  if (Math.sign(vx) === Math.sign(offset) && Math.abs(offset) <= coasting) return 0;
  return offset > 0 ? BUTTONS.right : BUTTONS.left;
}

/** Walks (and falls, and steps out of pools) until the body's centre stands still at `x`. */
function goTo(x: number): Move {
  return ({ game, me }) => {
    const body = character(game, me);
    const settled = Math.abs(x - centreX(game, me)) < POSITION_TOLERANCE && body.vx === 0;
    if (settled && body.grounded) return null;
    return steerTo(game, me, x);
  };
}

/** Jumps, steering towards `x` from the take-off (or after `steerAfter` steps), until it lands. */
function jumpTo(x: number, steerAfter = 0): Move {
  let airSteps = -1;
  return ({ game, me, held }) => {
    if (airSteps < 0) {
      if ((held & BUTTONS.jump) !== 0) return 0;
      airSteps = 0;
      return BUTTONS.jump | (steerAfter === 0 ? steerTo(game, me, x) : 0);
    }
    airSteps += 1;
    if (airSteps > 2 && character(game, me).grounded) return null;
    return BUTTONS.jump | (airSteps >= steerAfter ? steerTo(game, me, x) : 0);
  };
}

/** A running jump: runs towards `to`, jumps as the body's centre passes `from`, then steers to land at `to`. */
function leap(from: number, to: number): Move {
  let airSteps = -1;
  const run = to > from ? BUTTONS.right : BUTTONS.left;
  return ({ game, me, held }) => {
    if (airSteps < 0) {
      const passed = to > from ? centreX(game, me) >= from : centreX(game, me) <= from;
      if (!passed || (held & BUTTONS.jump) !== 0) return run;
      airSteps = 0;
      return BUTTONS.jump | run;
    }
    airSteps += 1;
    if (airSteps > 2 && character(game, me).grounded) return null;
    return BUTTONS.jump | steerTo(game, me, to);
  };
}

/** Presses Action once (a lever toggles on the press). */
function pull(): Move {
  let pressed = false;
  return ({ held }) => {
    if (pressed) return null;
    if ((held & BUTTONS.action) !== 0) return 0;
    pressed = true;
    return BUTTONS.action;
  };
}

/** Stands still (on a button, on a lift, at a gate) until `ready` holds. */
function waitUntil(ready: (game: Game) => boolean): Move {
  return ({ game }) => (ready(game) ? null : 0);
}

type Plan = Record<Element, Move[]>;

/** Plays `levelIndex` from its countdown with the pilot; returns the game and the recorded script. */
function play(levelIndex: number, plan: Plan): { game: Game; script: ScriptStep[] } {
  const game = seatedGame({ levels: BUILT_IN_LEVELS, startLevelIndex: levelIndex, hearts: 1 });
  expect(startLevel(game).ok).toBe(true);
  const script = holdButtons(COUNTDOWN_STEPS, {});
  runScript(game, script);
  const queues: Plan = { fire: [...plan.fire], water: [...plan.water] };
  const held: Record<Element, number> = { fire: 0, water: 0 };
  while (game.phase === 'playing') {
    const entry: ScriptStep = {};
    for (const me of ELEMENTS) {
      let mask = 0;
      for (let move = queues[me][0]; move; move = queues[me][0]) {
        const out = move({ game, me, held: held[me] });
        if (out !== null) {
          mask = out;
          break;
        }
        queues[me].shift();
      }
      entry[me] = mask;
      held[me] = mask;
    }
    script.push(entry);
    runScript(game, [entry]);
  }
  return { game, script };
}

// ---------------------------------------------------------------------------------------------------------------
// Conditions the plans wait for.

const moverAt = (index: number, end: 'from' | 'to') => (game: Game) => {
  const mover = game.level.movers[index];
  const position = game.world.movers[index];
  return mover !== undefined && position?.x === mover[end][0] && position.y === mover[end][1];
};
const deviceOn = (index: number) => (game: Game) => game.world.devices[index] === true;
const standsIn = (element: Element, x0: number, x1: number, feet: number) => (game: Game) =>
  character(game, element).grounded &&
  centreX(game, element) >= x0 &&
  centreX(game, element) <= x1 &&
  Math.abs(feetY(game, element) - feet) < 0.01;

// ---------------------------------------------------------------------------------------------------------------
// The intended solutions: where each character goes, in cell x coordinates, and who waits for whom.

const PLANS: Record<(typeof BUILT_IN_LEVEL_IDS)[number], Plan> = {
  // Both run the same zigzag: floor right, stairs, middle floor left, stairs, top floor right. Each walks through
  // its own pool and jumps the other's.
  'first-steps': {
    fire: [
      leap(4.6, 7.5), // onto the bump
      goTo(14.5), // through the lava (gem [11, 15]) and out
      leap(15.4, 18.6), // over the water
      goTo(27.3),
      jumpTo(29.3), // up through the one-way step (gem [29, 13])
      jumpTo(26.5),
      jumpTo(24.3), // onto the middle floor
      leap(21.4, 18), // over the water
      goTo(4.6), // through the lava (gem [11, 10])
      jumpTo(2.3), // left stairs
      jumpTo(5.2),
      jumpTo(8.5), // top floor
      goTo(14.5),
      jumpTo(14.5), // up onto the floating platform (gem [14, 3])
      goTo(27.5), // Fire's door
    ],
    water: [
      leap(4.6, 7.5),
      goTo(9),
      leap(10.4, 13.8), // over the lava
      goTo(27.3), // through the water (gem [16, 15])
      jumpTo(29.3),
      jumpTo(26.5),
      jumpTo(24.3),
      goTo(14.5), // through the water (gem [20, 10])
      leap(13.6, 10.2), // over the lava
      goTo(4.6),
      jumpTo(2.3), // gem [2, 8]
      jumpTo(5.2),
      jumpTo(8.5),
      goTo(17.5),
      jumpTo(17.5), // gem [17, 3]
      goTo(29.5), // Water's door
    ],
  },

  // Fire holds the button while Water goes through the gate; Water waits at the lever until Fire stands on the lift,
  // then pulls it and the lift carries Fire to the top floor.
  'hold-on': {
    fire: [
      goTo(18.5), // onto the button: the gate opens
      waitUntil((game) => centreX(game, 'water') > 22.5), // Water is past the gate
      goTo(9.5), // into the lava (gem [9, 15])
      goTo(6.5),
      jumpTo(6.5), // gem [6, 13], jumping in the lava
      goTo(4.5),
      jumpTo(2.5), // onto the lift
      waitUntil(moverAt(1, 'to')), // Water pulls the lever; the lift rises to the top floor
      goTo(3.5),
      jumpTo(3.5), // gem [3, 4]
      goTo(13.5), // through the top lava (gem [8, 5]) to Fire's door
    ],
    water: [
      waitUntil(moverAt(0, 'to')), // the gate is open
      goTo(24.5), // through the gate into the water (gem [24, 15])
      goTo(28.6),
      jumpTo(29.3), // gem [29, 13]
      jumpTo(26.5), // the lever's step
      waitUntil(standsIn('fire', 1, 4, 15)), // Fire is on the lift
      pull(),
      jumpTo(29.3),
      goTo(29.5), // gem [29, 9]
      jumpTo(26.2),
      jumpTo(23.5), // top floor
      goTo(18.5), // gem [21, 5], Water's door
    ],
  },

  // Fire holds the left button while Water rides the ferry over the acid; Water holds the right button while Fire
  // rides it; then Water pulls the lever on its lane to open the gate on Fire's lane.
  crossing: {
    fire: [
      waitUntil(standsIn('water', 9, 12, 15)), // Water is on the ferry
      goTo(1.5), // onto the left button: the ferry carries Water over
      waitUntil(standsIn('water', 21.4, 30, 16)), // Water is across
      goTo(8.4), // off the button: the ferry comes back
      waitUntil(moverAt(0, 'from')),
      jumpTo(10.5), // onto the ferry
      waitUntil(moverAt(0, 'to')), // Water holds the right button (gem [12, 14] on the way)
      goTo(27.3),
      jumpTo(29.3), // gem [29, 13]
      jumpTo(26.5),
      jumpTo(23.5), // Fire's lane
      goTo(16.6), // through the lava (gem [19, 10])
      leap(15.4, 11.5), // over the acid (gem [11, 10])
      goTo(9.6),
      waitUntil(moverAt(1, 'to')), // Water pulls the lever: the gate opens
      goTo(5.5), // Fire's door
    ],
    water: [
      goTo(8.4),
      jumpTo(10.5), // onto the ferry (gem [17, 14] on the way)
      waitUntil(deviceOn(0)), // Fire is on the left button
      waitUntil(moverAt(0, 'to')),
      goTo(23.6), // across, beside the right button
      waitUntil(standsIn('fire', 9, 12, 15)), // Fire is on the ferry
      goTo(22.5), // onto the right button: the ferry carries Fire over
      waitUntil(standsIn('fire', 21.4, 30, 16)),
      goTo(27.3),
      jumpTo(29.3),
      jumpTo(26.5),
      jumpTo(29.3),
      goTo(29.5), // gem [29, 9]
      jumpTo(26.2),
      jumpTo(23.5), // Water's lane
      goTo(14.5), // through the water (gem [18, 5])
      leap(13.4, 9.5), // over the acid
      goTo(8.5),
      pull(), // the gate on Fire's lane opens
      goTo(4.5), // gem [6, 5], Water's door
    ],
  },

  // Each climbs its own shaft. Fire's lever at the bottom opens the gate to Water's half of the middle floor; Water's
  // lever there opens the gate to Fire's half. On the top floor they cross over: Fire holds the button while Water
  // comes through the gate, then Water holds it for Fire.
  'up-and-over': {
    fire: [
      goTo(4.5), // through the lava (gem [8, 15]) to Fire's lever
      pull(), // the gate to Water's half opens
      goTo(3.5),
      jumpTo(3.5), // straight up the left shaft, step by step
      jumpTo(3.5),
      jumpTo(3.5),
      goTo(7.5), // off the step onto the middle floor, before Fire's gate
      waitUntil(moverAt(1, 'to')), // Water pulls its lever: the gate opens
      goTo(12.5), // through the lava (gem [12, 10])
      goTo(14.5),
      jumpTo(14.5), // gem [14, 8]
      goTo(3.5), // back off the middle floor, down onto a step
      jumpTo(3.5), // on up the shaft
      jumpTo(3.5),
      jumpTo(6.5), // top floor
      goTo(9.5), // onto the button: the top gate opens
      waitUntil(standsIn('water', 9, 10, 6)), // Water is through and on the button
      goTo(18.5), // through the lava and the gate (gem [18, 5])
      leap(19.4, 22.5), // over the water
      goTo(24.5), // Fire's door
    ],
    water: [
      goTo(28.5), // through the water (gem [23, 15])
      jumpTo(28.5), // straight up the right shaft, step by step
      jumpTo(28.5),
      jumpTo(28.5),
      waitUntil(moverAt(0, 'to')), // Fire pulled its lever: the gate is open
      goTo(19.5), // off the step and through the water (gem [19, 10])
      goTo(17.5),
      pull(), // the gate to Fire's half opens
      jumpTo(17.5), // gem [17, 8]
      goTo(28.5), // back off the middle floor, down onto a step
      jumpTo(28.5), // on up the shaft
      jumpTo(28.5),
      jumpTo(25.5), // top floor
      waitUntil(moverAt(2, 'to')), // Fire is on the button
      goTo(13.5), // through the water and the gate (gem [13, 5])
      leap(13.4, 9.5), // over the lava, onto the button
      waitUntil((game) => centreX(game, 'fire') > 17.5), // Fire is through the gate
      goTo(7.5), // Water's door
    ],
  },
  // The finale. Fire holds the button while Water rides the ferry over the acid; Water's lever on the far bank brings
  // the ferry back across with Fire. Water's lever sends the lift up with Fire and calls it back down; Fire's lever at
  // the top brings it up again with Water. Only Water can wade to the lever that opens the gate to both doors.
  together: {
    fire: [
      goTo(8.4), // through the lava (gem [6, 15]), beside the button
      waitUntil(standsIn('water', 10, 13, 15)), // Water is on the ferry
      goTo(9.5), // onto the button: the ferry carries Water over
      waitUntil(standsIn('water', 22, 31, 16)), // Water is across
      goTo(8.4), // off the button: the ferry comes back
      waitUntil(moverAt(0, 'from')),
      jumpTo(11), // onto the ferry
      waitUntil(moverAt(0, 'to')), // Water pulls its lever (gem [15, 14] on the way)
      leap(23.4, 26.8), // over the water
      goTo(28.5),
      jumpTo(28.5), // straight up the right shaft
      jumpTo(28.5),
      jumpTo(25.5), // the middle floor
      leap(20.4, 17), // through the lava (gem [21, 10]) and over the water
      jumpTo(14.5), // over the lift
      goTo(4.5), // into the lava bay (gem [4, 10])
      goTo(11.5),
      jumpTo(14.5), // onto the lift
      waitUntil(moverAt(1, 'to')), // Water pulls its lever: the lift rises
      goTo(16.5), // off the lift, at the top lever
      waitUntil(standsIn('water', 13, 16, 10)), // the lift is back down with Water on it
      pull(), // the lift rises again
      goTo(22.4), // through the lava (gem [18, 5]) to the gate
      waitUntil(moverAt(2, 'to')), // Water pulls the vault lever
      goTo(27.5), // Fire's door
    ],
    water: [
      leap(5.4, 8.5), // over the lava
      jumpTo(11), // onto the ferry
      waitUntil(moverAt(0, 'to')), // Fire holds the button (gem [17, 14] on the way)
      goTo(23.5), // off the ferry, at the lever
      waitUntil(standsIn('fire', 10, 13, 15)), // Fire is on the ferry
      pull(), // the ferry carries Fire over and stays
      goTo(28.5), // through the water (gem [24, 15])
      jumpTo(28.5), // straight up the right shaft
      jumpTo(28.5),
      jumpTo(25.5), // the middle floor
      leap(23.4, 19), // over the lava into the water (gem [18, 10])
      goTo(16.5), // the bottom lever
      waitUntil((game) => centreX(game, 'fire') < 8), // Fire went for the gem in the lava bay
      waitUntil(standsIn('fire', 13, 16, 10)), // Fire is on the lift
      pull(), // the lift rises
      waitUntil(standsIn('fire', 16.4, 31, 6)), // Fire is off it at the top
      pull(), // the lift comes back down
      waitUntil(moverAt(1, 'from')),
      jumpTo(14.5), // onto the lift
      waitUntil(moverAt(1, 'to')), // Fire pulls the top lever
      goTo(3.5), // through the water (gem [6, 5]) to the vault lever
      pull(), // the gate to the doors opens
      leap(17.4, 21.2), // back over the lift, then over the lava
      goTo(29.5), // Water's door
    ],
  },
};

describe.each(BUILT_IN_LEVEL_IDS.map((id, index) => [id, index] as const))(
  'built-in level %s',
  (id, index) => {
    it('is cleared by its intended solution with one heart each, within the time limit', () => {
      const { game, script } = play(index, PLANS[id]);
      expect(game.outcome, JSON.stringify(game.world)).toMatchObject({
        result: 'cleared',
      });
      expect(game.hearts).toEqual({ fire: 1, water: 1 });
      expect(game.outcome?.timeMs).toBeLessThan(game.timeLimitMs);

      // The recorded buttons alone replay to the same clear.
      const replay = seatedGame({ levels: BUILT_IN_LEVELS, startLevelIndex: index, hearts: 1 });
      expect(startLevel(replay).ok).toBe(true);
      runScript(replay, script);
      expect(replay.outcome).toEqual(game.outcome);
    });
  },
);
