/** Which topic-metrics rows do one run's measured values make under the metric registry? */
import {
  TopicMetricsRowContract, type MetricPopulation, type TopicMetricsRow,
} from "@idhazh/common-contracts";
import type { TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";

/** One measured value: numerator over denominator, with its interval when one was estimated. */
export type MetricValue = {
  metric_id: string;
  numerator: number;
  denominator: number;
  interval?: { low: number; high: number };
};

/** The only metric a placement run files: how many of its new story clusters the saved topics miss. */
export const PLACEMENT_METRIC_ID = "new_unassigned_share";

export const listPlacementValues = (coverage: { new_clusters: number; uncovered: number } | null): MetricValue[] =>
  coverage === null ? []
    : [{ metric_id: PLACEMENT_METRIC_ID, numerator: coverage.uncovered, denominator: coverage.new_clusters }];

export function buildMetricRows(input: {
  registry: TopicMetricsRegistry;
  values: readonly MetricValue[];
  date: string;
  runId: string;
  population: MetricPopulation;
  settingDigest: string;
  judgeFingerprint: string | null;
}): TopicMetricsRow[] {
  const declared = new Map(input.registry.metrics.map(metric => [metric.id, metric]));
  const seen = new Set<string>();
  return input.values.flatMap(value => {
    const metric = declared.get(value.metric_id);
    if (metric === undefined) throw new Error(`${value.metric_id} is not a metric in the registry`);
    if (seen.has(metric.id)) throw new Error(`${metric.id} was measured twice`);
    seen.add(metric.id);
    if ((metric.cost === "judged") !== (input.judgeFingerprint !== null)) {
      throw new Error(`${metric.id} is ${metric.cost}, so it ${metric.cost === "judged" ? "needs a" : "takes no"} judge fingerprint`);
    }
    // Nothing to average over means nothing was measured, which a missing row already says.
    if (value.denominator === 0) return [];
    return [TopicMetricsRowContract.schema.parse({
      date: input.date,
      run_id: input.runId,
      metric_id: metric.id,
      metric_version: metric.version,
      level: metric.level,
      population: input.population,
      numerator: value.numerator,
      denominator: value.denominator,
      interval_low: value.interval?.low ?? null,
      interval_high: value.interval?.high ?? null,
      setting_digest: input.settingDigest,
      judge_fingerprint: input.judgeFingerprint,
    })];
  });
}
