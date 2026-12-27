/** Which lifecycle counts does one run's grown tree show? */
import type { MetricValue } from "./build-metric-rows";
import type { ViewFacts } from "./declare-view-facts";

/** States are shares of the hot events; recoveries and retirements count this run's. */
export function listLifecycleValues(lifecycle: ViewFacts["lifecycle"]): MetricValue[] {
  const { hot, emerging, active, fading, recovered, retired } = lifecycle;
  return [
    { metric_id: "events_emerging", numerator: emerging, denominator: hot },
    { metric_id: "events_active", numerator: active, denominator: hot },
    { metric_id: "events_fading", numerator: fading, denominator: hot },
    { metric_id: "events_recovered", numerator: recovered, denominator: 1 },
    { metric_id: "events_retired", numerator: retired, denominator: 1 },
  ];
}
