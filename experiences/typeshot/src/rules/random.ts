/** Standard mulberry32 PRNG: deterministic sequence of floats in [0, 1) from a 32-bit seed. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Derives a 32-bit unsigned seed from a random source in [0, 1). */
export function seedFromRandom(random: () => number): number {
  return Math.floor(random() * 4294967296) >>> 0;
}
