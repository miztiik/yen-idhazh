/** Settle story strength ties without depending on request order or locale. */
import type { Article } from "./declare-cluster-contracts";

export function compareStoryStrength(left: Article, right: Article): number {
  if (left.rank_score === null && right.rank_score !== null) return 1;
  if (left.rank_score !== null && right.rank_score === null) return -1;
  return (right.rank_score ?? 0) - (left.rank_score ?? 0)
    || left.introduced_by_run - right.introduced_by_run
    || (left.item_id < right.item_id ? -1 : left.item_id > right.item_id ? 1 : 0);
}

export const isLeadBand = (band: Article["band"]) => band === "high" || band === "medium";
