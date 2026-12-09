// Pure rules of the Powers game (GDD decisions 55 to 58): the push game where each team holds one power, drawn at the
// start of the match, and may use it once instead of a normal move. The power belongs to the team: any player of the
// team may use it on their turn. Applying a power is in `match.ts`, next to the other moves.
import type { Entry, Team } from './board.js';

/** Remove a rival mark, swap two marks, or push twice in a row. */
export const POWERS = ['remove', 'swap', 'double'] as const;
export type Power = (typeof POWERS)[number];

/** Each team's power for the match and whether it was already used. */
export type TeamPowers = Record<Team, { power: Power; used: boolean }>;

/** What a team does with its power: the targets the player picked. The server decides the result. */
export type PowerUse =
  | { power: 'remove'; cell: number }
  | { power: 'swap'; cells: [number, number] }
  | { power: 'double'; entries: [Entry, Entry] };

/** How many moves of the limit a power spends: a double spends the two pushes. */
export const powerCost = (power: Power): number => (power === 'double' ? 2 : 1);

/** Two different powers, one per team, drawn with `random` (a number in [0, 1) each call). */
export function drawPowers(random: () => number): Record<Team, Power> {
  const first = POWERS[Math.floor(random() * POWERS.length)] ?? POWERS[0];
  const rest = POWERS.filter((power) => power !== first);
  const second = rest[Math.floor(random() * rest.length)] ?? rest[0] ?? POWERS[0];
  return random() < 0.5 ? { X: first, O: second } : { X: second, O: first };
}

/** A team's powers at the start of a match: nothing used. */
export const freshPowers = (powers: Record<Team, Power>): TeamPowers => ({
  X: { power: powers.X, used: false },
  O: { power: powers.O, used: false },
});
