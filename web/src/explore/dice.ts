/** Numbers from 0 to 1 that depend only on the seed. */
export function dice(seed: number): () => number {
  let s = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), s | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

export const mix = <T,>(all: readonly T[], roll: () => number): T[] =>
  all.map((x) => ({ x, k: roll() })).sort((a, b) => a.k - b.k).map(({ x }) => x);
