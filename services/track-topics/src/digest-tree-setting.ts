/** Which digest names the grouping settings that shaped one topic map's tree? */
import { createHash } from "node:crypto";
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import type { Recipe } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";

export function digestTreeSetting(
  recipe: Recipe, settings: Pick<TrackTopicsSettings, "topics" | "events" | "cadence" | "tree">,
): string {
  const { preset_sha256, topic_prefix, event_prefix } = recipe;
  const { topics, events, cadence } = settings;
  const { founder_floor, recent_members, retrieval_candidates, fingerprint_match_floor, name_labels } = settings.tree;
  const tree = { founder_floor, recent_members, retrieval_candidates, fingerprint_match_floor, name_labels };
  return createHash("sha256")
    .update(canonicalSimilarityJson(
      { preset_sha256, topic_prefix, event_prefix, topics, events, cadence, tree }, false), "utf8")
    .digest("hex");
}
