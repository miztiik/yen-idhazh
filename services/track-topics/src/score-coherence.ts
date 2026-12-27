/** How often do each topic's words come close together in the stories, as gensim's C_v measures it? */

/** gensim's C_v: boolean windows of this many terms, and a floor added inside each logarithm. */
const WINDOW = 110;
const EPSILON = 1e-12;

/**
 * Each story is one list of terms. Topic words no story holds are left out, a topic needs two, and null
 * means no topic had two or the value is not a number.
 */
export function scoreCoherence(
  stories: readonly (readonly string[])[], topics: readonly (readonly string[])[],
): number | null {
  const present = new Set(stories.flat());
  const known = topics.map(words => words.filter(word => present.has(word))).filter(words => words.length >= 2);
  if (known.length === 0) return null;
  const idOf = new Map<string, number>();
  for (const word of known.flat()) if (!idOf.has(word)) idOf.set(word, idOf.size);
  const { windows, seen, together } = countWindows(stories.map(terms => terms.map(term => idOf.get(term) ?? -1)), idOf.size);

  const npmi = (a: number, b: number) => {
    const joint = a === b ? seen[a]! : together[Math.min(a, b) * idOf.size + Math.max(a, b)]!;
    const pointwise = Math.log((joint / windows + EPSILON) / ((seen[a]! / windows) * (seen[b]! / windows)));
    return pointwise / -Math.log(joint / windows + EPSILON);
  };
  const norm = (values: readonly number[]) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  // Each word against its whole topic: the cosine of the two vectors of NPMI with every topic word.
  const coherence = known.map(words => {
    const ids = words.map(word => idOf.get(word)!);
    const rows = ids.map(a => ids.map(b => npmi(a, b)));
    const whole = ids.map((_, at) => rows.reduce((sum, row) => sum + row[at]!, 0));
    const similarity = rows.map(row =>
      row.reduce((sum, value, at) => sum + value * whole[at]!, 0) / (norm(row) * norm(whole)));
    return similarity.reduce((sum, value) => sum + value, 0) / similarity.length;
  });
  const value = coherence.reduce((sum, row) => sum + row, 0) / coherence.length;
  return Number.isFinite(value) ? value : null;
}

/**
 * How many windows hold each word, and each pair. A story shorter than a window is one window. As gensim
 * does, a word leaving the window is dropped even when the window still holds it elsewhere.
 */
function countWindows(stories: readonly (readonly number[])[], size: number) {
  const seen = new Float64Array(size);
  const together = new Float64Array(size * size);
  const inWindow: number[] = [];
  const slot = new Int32Array(size).fill(-1);
  const add = (id: number) => {
    if (id < 0 || slot[id]! >= 0) return;
    slot[id] = inWindow.length;
    inWindow.push(id);
  };
  const drop = (id: number) => {
    if (id < 0 || slot[id]! < 0) return;
    const last = inWindow.pop()!;
    if (last !== id) {
      inWindow[slot[id]!] = last;
      slot[last] = slot[id]!;
    }
    slot[id] = -1;
  };
  const count = () => {
    for (let i = 0; i < inWindow.length; i++) {
      const a = inWindow[i]!;
      seen[a]!++;
      for (let j = i + 1; j < inWindow.length; j++) {
        const b = inWindow[j]!;
        together[a < b ? a * size + b : b * size + a]!++;
      }
    }
  };
  let windows = 0;
  for (const terms of stories) {
    while (inWindow.length > 0) drop(inWindow[0]!);
    const first = Math.min(WINDOW, terms.length);
    for (let at = 0; at < first; at++) add(terms[at]!);
    count();
    windows++;
    for (let start = 1; start + WINDOW <= terms.length; start++) {
      drop(terms[start - 1]!);
      add(terms[start + WINDOW - 1]!);
      count();
      windows++;
    }
  }
  return { windows, seen, together };
}
