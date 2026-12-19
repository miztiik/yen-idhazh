/** Validate the existing model owner's private serving measurement. */
import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { SERVING_SERIES, TaskPerformanceMeasurementSchema } from "@idhazh/common-contracts";
import { regularLedgerPath } from "@idhazh/ledger-file-writer";
import type { recordDigestServing } from "./record-digest-serving";

type Capture = Parameters<typeof recordDigestServing>[0]["capture"];

export async function readDigestServingCapture(root: string, relativePath: string): Promise<Capture | null> {
  const path = await regularLedgerPath(root, relativePath, "file",
    () => new Error("Digest serving capture must be a regular private file"));
  const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path)));
  if (value === null) return null;
  const row = TaskPerformanceMeasurementSchema.parse(value);
  if (row.task_kind !== "model-serving" || row.subject_id === null || row.started_at === null) {
    throw new Error("Digest serving capture does not describe the owned model");
  }
  const capture: Capture = {
    subjectId: row.subject_id, outcome: row.outcome, startedAt: row.started_at, finishedAt: row.finished_at,
    modelLoadMs: row.model_load_ms,
    promptTokens: row[SERVING_SERIES.promptTokens], promptSeconds: row[SERVING_SERIES.promptSeconds],
    generationTokens: row[SERVING_SERIES.generationTokens], generationSeconds: row[SERVING_SERIES.generationSeconds],
    contextPeakTokens: row[SERVING_SERIES.contextPeak],
  };
  const mapped = TaskPerformanceMeasurementSchema.parse({
    task_kind: "model-serving", subject_id: capture.subjectId, outcome: capture.outcome,
    started_at: capture.startedAt, finished_at: capture.finishedAt,
    model_load_ms: capture.modelLoadMs,
    [SERVING_SERIES.promptTokens]: capture.promptTokens, [SERVING_SERIES.promptSeconds]: capture.promptSeconds,
    [SERVING_SERIES.generationTokens]: capture.generationTokens,
    [SERVING_SERIES.generationSeconds]: capture.generationSeconds,
    [SERVING_SERIES.contextPeak]: capture.contextPeakTokens,
  });
  if (!isDeepStrictEqual(row, mapped)) {
    throw new Error("Digest serving capture contains unsupported measurements");
  }
  return capture;
}
