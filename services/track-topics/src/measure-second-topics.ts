/** What share of the hot events in a topic are also in a second one? */
import type { MetricValue } from "./build-metric-rows";
import type { ViewFacts } from "./declare-view-facts";

export function listSecondTopicValues(events: ViewFacts["events"]): MetricValue[] {
  const placed = events.filter(event => event.topic_id !== null);
  return [{
    metric_id: "event_second_topic_share",
    numerator: placed.filter(event => event.also_topic_id !== null).length,
    denominator: placed.length,
  }];
}
