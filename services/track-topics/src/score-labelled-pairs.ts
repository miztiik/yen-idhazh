/** How well do replayed events match the labelled pairs: B-Cubed, CEAF-e, wrong and missed joins, near copies? */
import { measureExtrinsicQuality } from "../../cluster-stories/src/measure-cluster-quality";
import type { MetricValue } from "./build-metric-rows";
import { connectedSets, type LabelledPair } from "./read-labelled-pairs";

const share = (part: number, whole: number) => whole === 0 ? null : part / whole;

/** The labels' own events: stories joined by "same event" labels, every other event-labelled story alone. */
function goldEvents(pairs: readonly LabelledPair[]): string[][] {
  const same = connectedSets(pairs.filter(pair => pair.same_event));
  const grouped = new Set(same.flat());
  const alone = [...new Set(pairs.flatMap(pair => [pair.a, pair.b]))].filter(id => !grouped.has(id)).map(id => [id]);
  return [...same, ...alone];
}

export function scoreLabelledPairs(input: {
  pairs: readonly LabelledPair[];
  events: readonly (readonly string[])[];
  /** Topic-stage cosine of each pair, in the order of `pairs`. */
  similarity: readonly number[];
  nearCopySimilarity: number;
}) {
  const { pairs, events, similarity } = input;
  if (similarity.length !== pairs.length) throw new Error("Each labelled pair needs one similarity");
  const eventOf = new Map(events.flatMap((members, index) => members.map(id => [id, index] as const)));
  const joined = (pair: LabelledPair) => eventOf.get(pair.a) === eventOf.get(pair.b);
  // Events and joins are scored on the event labels, near copies on the occurrence labels: a copy tells one occurrence.
  const eventPairs = pairs.filter(pair => pair.same_event !== null);
  const scored = (held: readonly LabelledPair[]) => {
    const same = held.filter(pair => pair.same_event), different = held.filter(pair => !pair.same_event);
    return {
      wrong: share(different.filter(joined).length, different.length),
      missed: share(same.filter(pair => !joined(pair)).length, same.length),
    };
  };
  const nextDayPairs = eventPairs.filter(pair => pair.days_apart >= 1);
  const overall = scored(eventPairs), nextDay = scored(nextDayPairs);
  const nearCopies = pairs.filter((pair, index) =>
    pair.same_occurrence !== null && similarity[index]! >= input.nearCopySimilarity);
  const gold = goldEvents(eventPairs);
  const labelled = new Set(gold.flat());
  const predicted = events.map(members => members.filter(id => labelled.has(id))).filter(members => members.length > 0);
  const quality = labelled.size === 0 ? null : measureExtrinsicQuality(predicted, gold);
  return {
    labelled_reports: labelled.size,
    labelled_same_pairs: eventPairs.filter(pair => pair.same_event).length,
    labelled_different_pairs: eventPairs.filter(pair => !pair.same_event).length,
    b_cubed_precision: quality?.b_cubed_precision ?? null,
    b_cubed_recall: quality?.b_cubed_recall ?? null,
    b_cubed_f1: quality?.b_cubed_f1 ?? null,
    ceaf_e_f1: quality?.ceaf_e_f1 ?? null,
    wrong_join_share: overall.wrong,
    missed_join_share: overall.missed,
    next_day_wrong_join_share: nextDay.wrong,
    next_day_missed_join_share: nextDay.missed,
    next_day_same_pairs: nextDayPairs.filter(pair => pair.same_event).length,
    next_day_different_pairs: nextDayPairs.filter(pair => !pair.same_event).length,
    near_copy_precision: share(nearCopies.filter(pair => pair.same_occurrence).length, nearCopies.length),
    near_copy_labelled_pairs: nearCopies.length,
  };
}
export type LabelledScores = ReturnType<typeof scoreLabelledPairs>;

/** The scores as metric values: a share over the pairs or reports it counts, an F1 over itself. */
export function listLabelledValues(scores: LabelledScores): MetricValue[] {
  const count = (metric_id: string, ratio: number | null, total: number): MetricValue =>
    ({ metric_id, numerator: ratio === null ? 0 : Math.round(ratio * total), denominator: total });
  const mean = (metric_id: string, value: number | null, weight: number): MetricValue =>
    ({ metric_id, numerator: (value ?? 0) * weight, denominator: value === null ? 0 : weight });
  return [
    mean("labelled_b_cubed_precision", scores.b_cubed_precision, scores.labelled_reports),
    mean("labelled_b_cubed_recall", scores.b_cubed_recall, scores.labelled_reports),
    mean("labelled_b_cubed_f1", scores.b_cubed_f1, 1),
    mean("labelled_ceaf_e_f1", scores.ceaf_e_f1, 1),
    count("labelled_wrong_join_share", scores.wrong_join_share, scores.labelled_different_pairs),
    count("labelled_missed_join_share", scores.missed_join_share, scores.labelled_same_pairs),
    count("labelled_next_day_wrong_join_share", scores.next_day_wrong_join_share, scores.next_day_different_pairs),
    count("labelled_next_day_missed_join_share", scores.next_day_missed_join_share, scores.next_day_same_pairs),
    count("labelled_near_copy_precision", scores.near_copy_precision, scores.near_copy_labelled_pairs),
  ];
}
