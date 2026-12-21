/** File counters captured by the owner of the verified summarizer process. */
import { SERVING_SERIES, TaskPerformanceMeasurementSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { createDigestMachine } from "./record-digest-performance";

type Machine = Awaited<ReturnType<typeof createDigestMachine>>;
type Outcome = "success" | "error" | "cancelled";

// The model owner must verify its process and listening port before and after the capture.
export async function recordDigestServing(input: {
  machine: Machine;
  capture: {
    subjectId: string;
    outcome: Outcome;
    startedAt: string;
    finishedAt: string | null;
    modelLoadMs: number | null;
    promptTokens: number | null;
    promptSeconds: number | null;
    generationTokens: number | null;
    generationSeconds: number | null;
    contextPeakTokens: number | null;
  };
}) {
  const c = input.capture;
  z.iso.datetime().parse(c.startedAt);
  if ((c.promptTokens === null) !== (c.promptSeconds === null)) {
    throw new Error("Summarizer prompt counters must be observed together");
  }
  if (c.modelLoadMs === null && c.promptTokens === null && c.generationTokens === null && c.generationSeconds === null
    && c.contextPeakTokens === null) return undefined;
  const measurement = TaskPerformanceMeasurementSchema.parse({
    task_kind: "model-serving", subject_id: c.subjectId, outcome: c.outcome,
    started_at: c.startedAt, finished_at: c.finishedAt,
    model_load_ms: c.modelLoadMs,
    [SERVING_SERIES.promptTokens]: c.promptTokens,
    [SERVING_SERIES.promptSeconds]: c.promptSeconds,
    [SERVING_SERIES.generationTokens]: c.generationTokens,
    [SERVING_SERIES.generationSeconds]: c.generationSeconds,
    [SERVING_SERIES.contextPeak]: c.contextPeakTokens,
  });
  return input.machine.record("serve-summarizer", measurement);
}
