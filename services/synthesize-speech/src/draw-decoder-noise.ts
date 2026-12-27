/** Which random inputs does the nano decoder need, the same for the same seed? */

// The model's authors draw the creak curve as white noise low-passed to 25 Hz.
const CREAK_HZ = 25;

function seededUniform(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function seededNormal(seed: number): () => number {
  const uniform = seededUniform(seed);
  return () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform());
}

export function drawBreathNoise(length: number, seed: number): Float32Array {
  const normal = seededNormal(seed);
  return Float32Array.from({ length }, () => normal());
}

export function drawCreakCurve(length: number, sampleRate: number): Float32Array {
  const normal = seededNormal(1);
  const step = Math.round(sampleRate / (2 * CREAK_HZ));
  // Straight lines between knots keep two thirds of the knots' variance, hence the extra factor.
  const spread = Math.sqrt((2 * CREAK_HZ) / sampleRate) * Math.sqrt(1.5);
  const knots = Array.from({ length: Math.ceil(length / step) + 1 }, () => normal() * spread);
  return Float32Array.from({ length }, (_, i) => {
    const at = Math.floor(i / step);
    const share = (i % step) / step;
    return knots[at]! * (1 - share) + knots[at + 1]! * share;
  });
}
