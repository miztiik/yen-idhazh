/** Which topic-metrics values does the report compare: this run's and the ledger's past runs? */
import type { TopicMetricsRow } from "@idhazh/common-contracts";
import type { TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { HOME_PILLED_METRIC_ID, PLACEMENT_METRIC_ID } from "../build-metric-rows";
import { loadQualitySettings } from "../declare-quality-settings";
import { readMetricHistory } from "../file-metric-rows";
import { readMetricRows } from "../hold-metric-rows";
import { loadMetricRegistry } from "../load-metric-registry";
import { listRunTallies } from "../measure-lifecycle";

/** What a placement run files about itself. */
const PLACEMENT_RUN_IDS = new Set([
  PLACEMENT_METRIC_ID, HOME_PILLED_METRIC_ID,
  ...listRunTallies({ recovered: 0, retired: 0 }).map(value => value.metric_id),
]);

/** One run's live values, by metric id. */
export type RunMeasures = { date: string; run_id: string; rows: ReadonlyMap<string, TopicMetricsRow> };
export type QualityFacts = {
  registry: TopicMetricsRegistry | null;
  current: RunMeasures | null;
  history: readonly RunMeasures[];
};

export function groupRuns(rows: readonly TopicMetricsRow[]): RunMeasures[] {
  const runs = new Map<string, { date: string; run_id: string; rows: Map<string, TopicMetricsRow> }>();
  for (const row of rows.filter(each => each.population === "live")) {
    const run = runs.get(row.run_id) ?? { date: row.date, run_id: row.run_id, rows: new Map() };
    run.rows.set(row.metric_id, row);
    runs.set(row.run_id, run);
  }
  // A council night files only judged rows and a placement run only its drift, tallies and pilled share: no window.
  return [...runs.values()].filter(run => [...run.rows.values()]
    .some(row => row.judge_fingerprint === null && !PLACEMENT_RUN_IDS.has(row.metric_id)));
}

export async function readQualityFacts(root: string, directory: string): Promise<QualityFacts> {
  const [current = null] = groupRuns(await readMetricRows(directory) ?? []);
  if (current === null) return { registry: null, current, history: [] };
  const registry = await loadMetricRegistry(root);
  try {
    const { trend_days } = await loadQualitySettings(root);
    return { registry, current, history: groupRuns(await readMetricHistory(root, current.date, trend_days)) };
  } catch (error) {
    writeLogLine(`::warning title=Topic metrics::past rows were not read (${error instanceof Error ? error.name : "unknown"})`);
    return { registry, current, history: [] };
  }
}
