/** Which past topic-metrics rows does the metrics ledger hold, and how does one run file its own? */
import { TopicMetricsRowContract, type TopicMetricsRow } from "@idhazh/common-contracts";
import type { LedgerRegistration, PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { loadRunLedger, persistRunRows, readDayRows } from "./file-run-rows";

export const METRICS_LEDGER = "topic-metrics";
const DAY_MS = 86_400_000;

export const loadMetricsRegistration = (root: string): Promise<LedgerRegistration> => loadRunLedger(root, METRICS_LEDGER);

/** The rows of one run, filed under that run's day. */
export const persistMetricRows = (input: {
  root: string;
  outputRoot: string;
  rows: readonly TopicMetricsRow[];
  attempt: number;
  revision: string;
}): Promise<readonly PersistedLedgerFile[]> =>
  persistRunRows({ ...input, ledger: METRICS_LEDGER, contract: TopicMetricsRowContract });

/** The settled rows of the named UTC days before `today`, oldest first; a day without rows adds none. */
export function readMetricHistory(root: string, today: string, days: number): Promise<TopicMetricsRow[]> {
  const named = Array.from({ length: days }, (_, back) =>
    new Date(Date.parse(`${today}T00:00:00Z`) - (days - back) * DAY_MS).toISOString().slice(0, 10));
  return readDayRows(root, METRICS_LEDGER, TopicMetricsRowContract, named);
}
