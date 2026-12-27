/** Which digest names the grouping settings that shaped one topic map's tree? */
import { createHash } from "node:crypto";
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import type { AppliedSettings } from "./decide-tree-trial";
import type { Recipe } from "./declare-topic-contracts";

export function digestTreeSetting(
  recipe: Recipe, settings: Pick<AppliedSettings, "topics" | "events" | "cadence" | "tree" | "scorer">,
): string {
  const { preset_sha256, topic_prefix, event_prefix } = recipe;
  const { topics, events, cadence, scorer } = settings;
  const { founder_floor, recent_members, retrieval_candidates, fingerprint_match_floor, name_labels } = settings.tree;
  const tree = { founder_floor, recent_members, retrieval_candidates, fingerprint_match_floor, name_labels };
  return createHash("sha256")
    .update(canonicalSimilarityJson({
      preset_sha256, topic_prefix, event_prefix, topics, events, cadence, tree,
      // Named only when a scorer joins, so the digest of the fixed rule stays as it was.
      ...scorer === undefined ? {} : { scorer },
    }, false), "utf8")
    .digest("hex");
}
