/** Where does one run keep its topic-metrics rows between its stages and its record job? */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { TopicMetricsRowContract, type TopicMetricsRow } from "@idhazh/common-contracts";
import { z } from "zod";

/** Kept beside the telemetry receipts, so the telemetry artifact carries it to the record job. */
export const METRIC_ROWS_FILE = "topic-metrics.json";

export async function writeMetricRows(directory: string, rows: readonly TopicMetricsRow[]): Promise<void> {
  const file = join(directory, METRIC_ROWS_FILE);
  await mkdir(directory, { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(rows));
  await rename(`${file}.tmp`, file);
}

export async function appendMetricRows(directory: string, rows: readonly TopicMetricsRow[]): Promise<void> {
  await writeMetricRows(directory, [...await readMetricRows(directory) ?? [], ...rows]);
}

export async function readMetricRows(directory: string): Promise<TopicMetricsRow[] | null> {
  try {
    return z.array(TopicMetricsRowContract.schema).parse(JSON.parse(await readFile(join(directory, METRIC_ROWS_FILE), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
