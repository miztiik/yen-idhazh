/** Which rule decided one run's merges and splits, as its changes and weights name it? */
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import { createHash } from "node:crypto";

export const nameRevisionRule = (rule: Readonly<Record<string, unknown>>) =>
  `revise-${createHash("sha256").update(canonicalSimilarityJson(rule, false)).digest("hex").slice(0, 12)}`;
