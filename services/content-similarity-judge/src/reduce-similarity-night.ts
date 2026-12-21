/** Reduce the two lightly sampled ends, runner funnels and known-answer pairs. */
import { canonicalDiagnosticLexemes, canonicalSimilarityJson } from "./canonical-similarity-json";
import { CanaryAnswers, CanaryExpectations, readDiagnostic } from "./declare-similarity-diagnostics";
import type { SimilarityPairRow } from "./declare-similarity-pair-row";
import type { SimilarityRunnerRow } from "./declare-similarity-runner-row";
import { accurateSum, countRounded } from "./reduce-similarity-numbers";

export function endColumns(draw: readonly SimilarityPairRow[], tonight: readonly SimilarityPairRow[]) {
  function end(bucket: "fully_similar" | "fully_dissimilar", verdict: "YES" | "NO") {
    let available: number | undefined;
    for (const row of [...draw, ...tonight]) {
      if (row.bucket !== bucket) continue;
      if (available !== undefined && available !== row.slice_pairs_available) throw new Error("The draw and returns name different pool sizes");
      available = row.slice_pairs_available;
    }
    const usable = tonight.filter(row => row.bucket === bucket && row.readings_agree);
    const weights = usable.flatMap(row => row.verdict === verdict && row.sampling_chance ? [1 / row.sampling_chance] : []);
    return [available ?? 0, usable.length, usable.length ? accurateSum(weights) : null] as const;
  }
  const [above_upper_pairs_available, above_upper_pairs_usable, above_upper_same_story_estimated] = end("fully_similar", "YES");
  const [below_lower_pairs_available, below_lower_pairs_usable, below_lower_different_story_estimated] = end("fully_dissimilar", "NO");
  return { above_upper_pairs_available, above_upper_pairs_usable, above_upper_same_story_estimated,
    below_lower_pairs_available, below_lower_pairs_usable, below_lower_different_story_estimated };
}

function mergedCanaryAnswers(readings: readonly SimilarityRunnerRow[]) {
  const merged = new Map<string, unknown>(), owners = new Map<string, number>();
  const reasons = new Map<string, unknown>();
  for (const reading of [...readings].sort((a, b) => a.work_part_index - b.work_part_index)) {
    if (reading.canary_answers === null) continue;
    const entries = canonicalDiagnosticLexemes(reading.canary_answers) as Record<string, unknown>;
    const notes = reading.canary_reasons === null ? {} : canonicalDiagnosticLexemes(reading.canary_reasons) as Record<string, unknown>;
    for (const [key, answer] of Object.entries(entries)) {
      if (merged.has(key)) {
        console.warn(JSON.stringify({ stage: "review-thresholds", reason: "repeated_canary",
          canary: key, retained_runner: owners.get(key), later_runner: reading.work_part_index }));
        continue;
      }
      merged.set(key, answer);
      owners.set(key, reading.work_part_index);
      if (notes[key] !== undefined) reasons.set(key, notes[key]);
    }
  }
  return {
    canary_answers: merged.size ? canonicalSimilarityJson(Object.fromEntries(merged), false) : null,
    canary_reasons: reasons.size ? canonicalSimilarityJson(Object.fromEntries(reasons), false) : null,
  };
}

export function runnerColumns(readings: readonly SimilarityRunnerRow[], expected: number) {
  const sum = (key: keyof Pick<SimilarityRunnerRow, "pairs_dealt" | "pairs_valid" | "pairs_agreed" | "pairs_unreadable"
    | "pairs_refused" | "pairs_abandoned">) => readings.reduce((total, row) => total + row[key], 0);
  const seconds = readings.flatMap(row => row.decode_seconds_total === null ? [] : [row.decode_seconds_total]);
  const timeouts = readings.flatMap(row => row.pairs_timed_out === null ? [] : [row.pairs_timed_out]);
  const valid = sum("pairs_valid"), agreed = sum("pairs_agreed");
  const unclear = readings.reduce((total, row) => total + countRounded((row.unclear_rate ?? 0) * row.pairs_agreed), 0);
  return {
    runners_expected: expected, runners_reported: readings.length,
    pairs_dealt: sum("pairs_dealt"), pairs_valid: valid, pairs_agreed: agreed,
    pairs_unreadable: sum("pairs_unreadable"), pairs_refused: sum("pairs_refused"), pairs_abandoned: sum("pairs_abandoned"),
    pairs_timed_out: timeouts.length && timeouts.length === readings.length ? timeouts.reduce((a, b) => a + b, 0) : null,
    disagreement_rate: valid ? (valid - agreed) / valid : null, unclear_rate: agreed ? unclear / agreed : null,
    decode_seconds_total: seconds.length ? accurateSum(seconds) : null,
    decode_seconds_slowest_runner: seconds.length ? Math.max(...seconds) : null,
    ...mergedCanaryAnswers(readings),
  };
}

export function canaryColumns(canaries: readonly { id: string; expected: "YES" | "NO" | "UNCLEAR" }[], text: string | null) {
  const expected = CanaryExpectations.parse(Object.fromEntries(canaries.map(pair => [pair.id, pair.expected])));
  const answers = text === null ? {} : readDiagnostic(text, CanaryAnswers);
  const observed = Object.keys(expected).flatMap(key => {
    const answer = answers[key];
    return answer && answer[0] !== null && answer[0] === answer[1] ? [[key, answer[0]] as const] : [];
  });
  let kappa: number | null = null;
  const size = Object.keys(expected).length;
  if (observed.length === size) {
    const chance = Object.values(expected).reduce((sum, word) => sum + observed.filter(([, got]) => got === word).length, 0);
    const denominator = size * size - chance;
    if (denominator) kappa = (size * observed.filter(([key, got]) => got === expected[key]).length - chance) / denominator;
  }
  return { canary_expectations: canonicalSimilarityJson(expected, false), canary_kappa_pairs: observed.length, canary_kappa: kappa };
}
