/** How many questions of each kind does one night draw, from the registry's sample sizes and the frozen counts? */
import type { TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";
import type { JudgedSettings } from "./declare-quality-settings";
import type { StratumQuota } from "./draw-tree-cases";
import { GAP_BUCKETS } from "./list-tree-candidates";

/** `total` split by weight, the largest remainders taking what rounding down leaves. */
function split(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((held, weight) => held + weight, 0);
  if (sum === 0) return weights.map(() => 0);
  const exact = weights.map(weight => total * weight / sum);
  const counts = exact.map(Math.floor);
  const byRemainder = exact.map((value, index) => [value - counts[index]!, index] as const)
    .sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, index] of byRemainder.slice(0, total - counts.reduce((held, count) => held + count, 0))) counts[index]!++;
  return counts;
}

const sampleOf = (registry: TopicMetricsRegistry) => (id: string) =>
  registry.metrics.find(metric => metric.id === id)?.nightly_sample ?? 0;

/** Joins the linker made and refused, by day gap; a gap's refusals split between near misses, rejections and names. */
function joinQuotas(registry: TopicMetricsRegistry, judged: JudgedSettings, total?: number): StratumQuota[] {
  const sample = sampleOf(registry);
  const [made, refused] = ["wrong", "missed"].map(kind => GAP_BUCKETS.map(gap => sample(`event_${kind}_join_share_gap_${gap}`)));
  const sum = (values: number[]) => values.reduce((held, value) => held + value, 0);
  const joins = total === undefined ? sum(made!) : split(total, [sum(made!), sum(refused!)])[0]!;
  const misses = total === undefined ? sum(refused!) : total - joins;
  const { near, rejected, rare } = judged.miss_split;
  return [
    ...split(joins, made!).map((quota, index) => ({ pool: "join", name: `join:${GAP_BUCKETS[index]}`, quota })),
    ...split(misses, refused!).flatMap((gap, index) => split(gap, [near, rejected, rare]).map((quota, kind) =>
      ({ pool: "miss", name: `${["near", "rejected", "rare"][kind]}:${GAP_BUCKETS[index]}`, quota }))),
  ];
}

export function liveQuotas(registry: TopicMetricsRegistry, judged: JudgedSettings, contradictions: number): StratumQuota[] {
  const sample = sampleOf(registry);
  const mates = sample("cluster_mate_precision"), blocks = sample("cluster_b_cubed_f05");
  const copies = Math.ceil(mates / 5), disputed = Math.min(2, contradictions, blocks);
  const one = (pool: string, quota: number, name = pool) => ({ pool, name, quota });
  return [
    ...joinQuotas(registry, judged),
    one("member", sample("event_member_wrong_join_share")),
    one("mate", mates - copies), one("mate", copies, "mate_copy"),
    one("cross", sample("cluster_missed_join_share")),
    one("block", blocks - disputed), one("block", disputed, "contradiction"),
    one("odd_event", sample("topic_intruder_accuracy")), one("duplicate", sample("topic_duplicate_share")),
    one("odd_story", sample("event_intruder_accuracy")),
    one("name", sample("topic_name_coverage")), one("foil", sample("topic_name_foil_share")),
    one("revision_merge", sample("event_merge_precision")), one("revision_split", sample("event_split_precision")),
    one("merge_proposal", sample("event_merge_proposal_precision")),
    one("edge", sample("event_edge_precision")),
    one("pill", sample("pill_precision")),
    one("fact", sample("event_fact_precision")), one("explanation", sample("event_explanation_support")),
  ];
}

export function frozenQuotas(
  registry: TopicMetricsRegistry, judged: JudgedSettings, joins: number, blocks: number,
): StratumQuota[] {
  return [...joinQuotas(registry, judged, joins), { pool: "block", name: "block", quota: blocks }];
}
