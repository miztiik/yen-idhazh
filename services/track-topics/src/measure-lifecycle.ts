/** Which lifecycle counts does one run's tree show? */
import type { MetricValue } from "./build-metric-rows";
import type { ViewFacts } from "./declare-view-facts";

/** What one run brought back and let go; every run that links stories records both, so a day's runs add up. */
export const listRunTallies = (run: { recovered: number; retired: number }): MetricValue[] => [
  { metric_id: "events_recovered", numerator: run.recovered, denominator: 1 },
  { metric_id: "events_retired", numerator: run.retired, denominator: 1 },
];

/** States are shares of the hot events. */
export function listLifecycleValues(lifecycle: ViewFacts["lifecycle"]): MetricValue[] {
  const { hot, emerging, active, fading } = lifecycle;
  return [
    { metric_id: "events_emerging", numerator: emerging, denominator: hot },
    { metric_id: "events_active", numerator: active, denominator: hot },
    { metric_id: "events_fading", numerator: fading, denominator: hot },
    ...listRunTallies(lifecycle),
  ];
}
