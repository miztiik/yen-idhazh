/** Which topic-quality rows does the report compare: this run's and the ledger's past days? */
import type { TopicQualityRow } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadQualitySettings } from "../declare-quality-settings";
import { readQualityHistory } from "../file-quality-row";
import { readQualityRow } from "../hold-quality-row";

export type QualityFacts = { current: TopicQualityRow | null; history: readonly TopicQualityRow[] };

export async function readQualityFacts(root: string, directory: string): Promise<QualityFacts> {
  const current = await readQualityRow(directory);
  if (current === null) return { current, history: [] };
  try {
    const { trend_days } = await loadQualitySettings(root);
    return { current, history: await readQualityHistory(root, current.date, trend_days) };
  } catch (error) {
    writeLogLine(`::warning title=Topic quality::past rows were not read (${error instanceof Error ? error.name : "unknown"})`);
    return { current, history: [] };
  }
}
