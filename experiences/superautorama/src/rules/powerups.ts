// Power-ups (GDD §13): the per-lap draw, the shield and boost timers and the bananas on the track. Pure: the draw
// takes its randomness from a seeded generator kept in the race, so the same seed and throttle levels give the
// same race. `race.ts` decides when each of these applies.
import { POWER_UPS, type BananaOutcome, type PowerUp } from '../contracts.js';
import { msToTicks, V_MAX } from './physics.js';

/** How long a shield lasts once used, unless a banana ends it first. */
export const SHIELD_TICKS = msToTicks(6000);
/** How long a boost keeps the car deslot-immune. */
export const BOOST_TICKS = msToTicks(3000);
/** How far ahead of its target a banana lands: one second at top speed. */
export const BANANA_LEAD = V_MAX;
/** A car that passes a banana faster than this deslots (unless shielded); slower, it eases over it. */
export const BANANA_SAFE_SPEED = 0.4 * V_MAX;

/** A car's place among the cars still racing, for the draw. */
export type DrawPlace = 'leader' | 'middle' | 'last';

/** Draw weights by place: cars further back get more help; the leader has nobody to throw a banana at. */
export const DRAW_WEIGHTS: Readonly<Record<DrawPlace, Readonly<Record<PowerUp, number>>>> = {
  leader: { shield: 3, banana: 0, boost: 1 },
  middle: { shield: 1, banana: 2, boost: 2 },
  last: { shield: 1, banana: 2, boost: 3 },
};

/**
 * A car's place from the cars still racing strictly `ahead` of it and strictly `behind` it. Nobody ahead is the
 * leader, including a car alone or tied for the lead; nobody behind is last, including cars tied at the back.
 */
export function drawPlace(ahead: number, behind: number): DrawPlace {
  if (ahead <= 0) return 'leader';
  return behind <= 0 ? 'last' : 'middle';
}

/** A small seeded generator (mulberry32); its whole state is one 32-bit integer. */
export interface Rng {
  state: number;
}

export function createRng(seed: number): Rng {
  return { state: seed >>> 0 };
}

/** The next number in [0, 1), advancing the generator. */
export function nextRandom(rng: Rng): number {
  rng.state = (rng.state + 0x6d2b79f5) >>> 0;
  let t = rng.state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** A power-up drawn with the weights of `place`. */
export function drawPowerUp(rng: Rng, place: DrawPlace): PowerUp {
  const weights = DRAW_WEIGHTS[place];
  const total = POWER_UPS.reduce((sum, kind) => sum + weights[kind], 0);
  let pick = nextRandom(rng) * total;
  for (const kind of POWER_UPS) {
    pick -= weights[kind];
    if (pick < 0 && weights[kind] > 0) return kind;
  }
  // Only reached through rounding at the very top of the range: the last kind with any weight.
  return [...POWER_UPS].reverse().find((kind) => weights[kind] > 0) ?? 'shield';
}

/** What one car holds and has running. */
export interface CarPowerUps {
  held: PowerUp | null;
  shieldTicks: number;
  boostTicks: number;
}

export function createCarPowerUps(): CarPowerUps {
  return { held: null, shieldTicks: 0, boostTicks: 0 };
}

/** Starts a shield or a boost (restarting it if it is running). A banana is placed by the race, not here. */
export function activate(state: CarPowerUps, kind: 'shield' | 'boost'): void {
  if (kind === 'shield') state.shieldTicks = SHIELD_TICKS;
  else state.boostTicks = BOOST_TICKS;
}

/** One step of the running shield and boost. */
export function tickEffects(state: CarPowerUps): void {
  state.shieldTicks = Math.max(0, state.shieldTicks - 1);
  state.boostTicks = Math.max(0, state.boostTicks - 1);
}

/** Drops everything: the car no longer races. */
export function clearPowerUps(state: CarPowerUps): void {
  state.held = null;
  state.shieldTicks = 0;
  state.boostTicks = 0;
}

/** A banana on a lane, at a total distance since "go" (the same terms as a car's `s`). */
export interface Banana {
  lane: number;
  s: number;
}

/** Where a banana thrown at a car at distance `targetS` lands. */
export function bananaLandingS(targetS: number): number {
  return targetS + BANANA_LEAD;
}

/** Index of the first banana of `lane` passed while moving from `from` (excluded) to `to` (included); -1 if none. */
export function crossedBanana(
  bananas: readonly Banana[],
  lane: number,
  from: number,
  to: number,
): number {
  let found = -1;
  for (const [index, banana] of bananas.entries()) {
    if (banana.lane !== lane || banana.s <= from || banana.s > to) continue;
    const current = bananas[found];
    if (!current || banana.s < current.s) found = index;
  }
  return found;
}

/** What a banana does to a car that reaches it at speed `v`: a shield takes it; otherwise speed decides. */
export function bananaOutcome(v: number, shielded: boolean): BananaOutcome {
  if (shielded) return 'blocked';
  return v > BANANA_SAFE_SPEED ? 'hit' : 'eased';
}
