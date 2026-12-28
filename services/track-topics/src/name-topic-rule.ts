/** Which rule name do event-to-topic weights and topic changes carry? */
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import { createHash } from "node:crypto";
import type { TrackTopicsSettings } from "./declare-topic-settings";

export const nameTopicRule = (settings: TrackTopicsSettings["topics"]) =>
  `topics-${createHash("sha256").update(canonicalSimilarityJson(settings, false)).digest("hex").slice(0, 12)}`;
