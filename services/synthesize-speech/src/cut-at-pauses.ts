/** Where is a recording cut so that each part fits a recogniser's window? */

const WINDOW_S = 0.1;

/** Parts of at most `maxSeconds`, each cut at the quietest tenth of a second in the last `searchSeconds` of the window. */
export function cutAtPauses(samples: Float32Array, sampleRate: number, maxSeconds: number, searchSeconds: number): Float32Array[] {
  const max = Math.round(maxSeconds * sampleRate);
  const search = Math.round(searchSeconds * sampleRate);
  const window = Math.max(1, Math.round(WINDOW_S * sampleRate));
  const parts: Float32Array[] = [];
  let from = 0;
  while (samples.length - from > max) {
    let cut = from + max;
    let quietest = Number.POSITIVE_INFINITY;
    for (let start = from + max - search; start + window <= from + max; start += window) {
      let energy = 0;
      for (let i = start; i < start + window; i++) energy += samples[i]! ** 2;
      if (energy < quietest) {
        quietest = energy;
        cut = start + Math.floor(window / 2);
      }
    }
    parts.push(samples.subarray(from, cut));
    from = cut;
  }
  parts.push(samples.subarray(from));
  return parts;
}
