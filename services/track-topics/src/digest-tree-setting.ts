/** Which digest names the grouping settings that shaped one topic map's tree? */
import { createHash } from "node:crypto";
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import type { AppliedSettings } from "./decide-tree-trial";
import type { Recipe } from "./declare-topic-contracts";

export function digestTreeSetting(
  recipe: Recipe, settings: Pick<AppliedSettings, "topics" | "events" | "cadence" | "tree" | "scorer" | "fact_names">,
): string {
  const { preset_sha256, topic_prefix, event_prefix } = recipe;
  const { topics, events, cadence, scorer, fact_names } = settings;
  // The settings that shape the tree: how clusters join and when events and topics merge or split.
  const {
    founder_floor, recent_members, retrieval_candidates, merge_split_agreeing_runs, merge_gap_days,
    merge_name_max_events, merge_shared_names, topic_term_count, topic_shared_terms, intruder_min_readings,
    intruder_accuracy_floor,
  } = settings.tree;
  const tree = {
    founder_floor, recent_members, retrieval_candidates, merge_split_agreeing_runs, merge_gap_days,
    merge_name_max_events, merge_shared_names, topic_term_count, topic_shared_terms, intruder_min_readings,
    intruder_accuracy_floor,
  };
  return createHash("sha256")
    .update(canonicalSimilarityJson({
      preset_sha256, topic_prefix, event_prefix, topics, events, cadence, tree,
      // Named only when in force, so the digest without them stays as it was.
      ...scorer === undefined ? {} : { scorer },
      ...fact_names === undefined ? {} : { fact_names },
    }, false), "utf8")
    .digest("hex");
}
