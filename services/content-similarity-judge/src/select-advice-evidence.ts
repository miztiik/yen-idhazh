/** Build comparable definitive evidence and leave out one linked article group at a time. */
import type { SimilarityPairRow } from "./declare-similarity-pair-row";
import type { AdviceGrid, Interval } from "./cut-advice-intervals";
import type { ReviewJudgeKnobs } from "./read-similarity-preparation-settings";
import {
  attemptReadings, byDate, byDateAndPair, currentPairs, evidenceDays, sameMeaning, type MeaningStamp,
} from "./select-threshold-evidence";
import { maxEvidenceDays } from "./read-similarity-preparation-settings";

export type AdviceReview = {
  date: string; lower: number; upper: number; returned: readonly SimilarityPairRow[]; prior: readonly SimilarityPairRow[];
};
export type Reading = readonly [MeaningStamp, number];
export const articleKeys = (row: SimilarityPairRow) => [row.left_url_key, row.right_url_key] as const;
export const sameReading = (a: Reading | null, b: Reading) => a !== null && a[1] === b[1] && sameMeaning(a[0], b[0]);

export function adviceInputs(review: AdviceReview, config: ReviewJudgeKnobs) {
  if (review.returned.some(row => row.date !== review.date)) throw new Error("Advice requires one digest's exact returned pairs");
  const identities = attemptReadings(review.returned);
  const first = identities.length === 1 ? identities[0]! : null;
  const reading: Reading | null = first !== null && first[1] !== null ? [first[0], first[1]] : null;
  const oldest = evidenceDays(review.date, maxEvidenceDays(config.thresholds))[0]!;
  const prior = review.prior.filter(row => row.date >= oldest && row.date < review.date).sort(byDate);
  const rows = reading === null ? [] : currentPairs([...prior, ...review.returned], reading[0])
    .filter(row => !row.headline && row.decision_stratum !== "same_outlet_fold"
      && row.judge_temperature === reading[1] && (row.verdict === "YES" || row.verdict === "NO"))
    .sort(byDateAndPair);
  return { review, reading, rows, missing: identities.length > 1 ? "mixed_readings" : "no_reading_identity" };
}
export type AdviceInputs = ReturnType<typeof adviceInputs>;

export function linkedGroups(rows: readonly SimilarityPairRow[]) {
  const links = new Map<string, Set<string>>();
  for (const row of rows) {
    const [left, right] = articleKeys(row), l = links.get(left) ?? new Set<string>(), r = links.get(right) ?? new Set<string>();
    links.set(left, l);
    links.set(right, r);
    if (row.verdict === "YES") { l.add(right); r.add(left); }
  }
  const groups = new Map<string, string>();
  for (const root of links.keys()) {
    if (groups.has(root)) continue;
    groups.set(root, root);
    const remaining = [root];
    while (remaining.length) {
      for (const next of links.get(remaining.pop()!)!) {
        if (!groups.has(next)) { groups.set(next, root); remaining.push(next); }
      }
    }
  }
  return groups;
}

export function selectAdviceWindow(inputs: AdviceInputs, grid: AdviceGrid, config: ReviewJudgeKnobs) {
  const rules = config.thresholds, maximum = maxEvidenceDays(rules), days = evidenceDays(inputs.review.date, maximum);
  for (let nights = rules.window_nights; nights <= maximum; nights++) {
    const inSpan = inputs.rows.filter(row => row.date >= days[maximum - nights]!);
    const near = inSpan.filter(row => Math.abs(row.similarity_score - grid.reference) <= rules.near_threshold_width);
    const groups = linkedGroups(inSpan);
    const touches = near.map(row => new Set(articleKeys(row).map(key => groups.get(key)!)));
    let gap: Interval | null = null;
    for (const below of [true, false]) {
      const touching = touches.filter((_, i) => (near[i]!.similarity_score < grid.reference) === below);
      if (touching.length === 0 || [...touching[0]!].some(group => touching.every(one => one.has(group)))) {
        gap = grid.interval(below ? -1 : 0);
        break;
      }
    }
    if (gap !== null && nights !== maximum) continue;
    const used = new Set(touches.flatMap(one => [...one]));
    return {
      nights, near, gap,
      *omissions() {
        for (const omitted of [...used].sort()) yield near.filter((_, i) => !touches[i]!.has(omitted));
      },
      articles: new Set([...groups].filter(([, group]) => used.has(group)).map(([key]) => key)),
    };
  }
  throw new Error("The configured advice window has no allowed size");
}
