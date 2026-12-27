/** Which metrics does config/topic-metrics.json declare? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { TopicMetricsRegistrySchema, type TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";

export const METRIC_REGISTRY_FILE = "config/topic-metrics.json";

export async function loadMetricRegistry(root: string): Promise<TopicMetricsRegistry> {
  return TopicMetricsRegistrySchema.parse(JSON.parse(await readFile(join(root, METRIC_REGISTRY_FILE), "utf8")));
}
