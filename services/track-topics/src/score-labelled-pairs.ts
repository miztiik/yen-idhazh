/** How well do replayed events match the labelled pairs: B-Cubed, CEAF-e, wrong and missed joins, near copies? */
import { measureExtrinsicQuality } from "../../cluster-stories/src/measure-cluster-quality";
import { connectedSets, type LabelledPair } from "./read-labelled-pairs";

const share = (part: number, whole: number) => whole === 0 ? null : part / whole;

/** The labels' own events: stories joined by "same" verdicts, every other labelled story alone. */
function goldEvents(pairs: readonly LabelledPair[]): string[][] {
  const same = connectedSets(pairs.filter(pair => pair.same));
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
  const scored = (held: readonly LabelledPair[]) => {
    const same = held.filter(pair => pair.same), different = held.filter(pair => !pair.same);
    return {
      wrong: share(different.filter(joined).length, different.length),
      missed: share(same.filter(pair => !joined(pair)).length, same.length),
    };
  };
  const overall = scored(pairs), nextDay = scored(pairs.filter(pair => pair.days_apart >= 1));
  const nearCopies = pairs.filter((_, index) => similarity[index]! >= input.nearCopySimilarity);
  const gold = goldEvents(pairs);
  const labelled = new Set(gold.flat());
  const predicted = events.map(members => members.filter(id => labelled.has(id))).filter(members => members.length > 0);
  const quality = labelled.size === 0 ? null : measureExtrinsicQuality(predicted, gold);
  return {
    labelled_reports: labelled.size,
    labelled_same_pairs: pairs.filter(pair => pair.same).length,
    labelled_different_pairs: pairs.filter(pair => !pair.same).length,
    b_cubed_precision: quality?.b_cubed_precision ?? null,
    b_cubed_recall: quality?.b_cubed_recall ?? null,
    b_cubed_f1: quality?.b_cubed_f1 ?? null,
    ceaf_e_f1: quality?.ceaf_e_f1 ?? null,
    wrong_join_share: overall.wrong,
    missed_join_share: overall.missed,
    next_day_wrong_join_share: nextDay.wrong,
    next_day_missed_join_share: nextDay.missed,
    near_copy_precision: share(nearCopies.filter(pair => pair.same).length, nearCopies.length),
    near_copy_labelled_pairs: nearCopies.length,
  };
}
export type LabelledScores = ReturnType<typeof scoreLabelledPairs>;

/** What a row holds when no labelled replay ran. */
export const UNSCORED: { [Key in keyof LabelledScores]: null } = {
  labelled_reports: null, labelled_same_pairs: null, labelled_different_pairs: null, b_cubed_precision: null,
  b_cubed_recall: null, b_cubed_f1: null, ceaf_e_f1: null, wrong_join_share: null, missed_join_share: null,
  next_day_wrong_join_share: null, next_day_missed_join_share: null, near_copy_precision: null,
  near_copy_labelled_pairs: null,
};
