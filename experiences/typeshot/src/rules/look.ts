/** Ship colours in join order. */
export const PLAYER_COLORS = [
  '#1CB0F6',
  '#FF4B4B',
  '#58CC02',
  '#FF9600',
  '#CE82FF',
  '#FFC800',
  '#2B70C9',
  '#FF86D0',
  '#00CD9C',
  '#B66E28',
  '#8549BA',
  '#89A800',
];

/** Number of ship models. */
export const SHIP_COUNT = 3;

export interface Look {
  /** Colour index into PLAYER_COLORS. */
  c: number;
  /** Ship model index. */
  s: number;
}

/**
 * Look of the n-th player in a room. The first 12 differ by colour; each colour lap shifts the
 * ship model, so the first 36 combinations are unique.
 */
export function lookFor(n: number): Look {
  return {
    c: n % PLAYER_COLORS.length,
    s: (n + Math.floor(n / PLAYER_COLORS.length)) % SHIP_COUNT,
  };
}
