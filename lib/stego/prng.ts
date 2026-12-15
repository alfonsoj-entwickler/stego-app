// Deterministic PRNG (mulberry32) and pixel-order generation for LSB steganography.

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generatePixelOrder(
  totalPixels: number,
  seed?: number,
): number[] {
  const order = Array.from({ length: totalPixels }, (_, i) => i);

  if (seed === undefined) {
    return order;
  }

  const random = mulberry32(seed);

  // Fisher-Yates shuffle, deterministic given the seed.
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }

  return order;
}
