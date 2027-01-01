/** How many tokens did the model server read and write for one run's calls, and in how long? */
import { SERVING_SERIES } from "@idhazh/common-contracts";
import type { ServingMeasurement } from "@idhazh/host-probes/machine-telemetry";

export type ReplyTimings = Readonly<{
  prompt_n?: number | null | undefined; prompt_ms?: number | null | undefined;
  predicted_n?: number | null | undefined; predicted_ms?: number | null | undefined;
}>;

export function countModelUse() {
  const totals = { replies: 0, prompt_n: 0, prompt_ms: 0, predicted_n: 0, predicted_ms: 0 };
  return {
    add(timings: ReplyTimings | null | undefined): void {
      const { prompt_n, prompt_ms, predicted_n, predicted_ms } = timings ?? {};
      if (prompt_n == null || prompt_ms == null || predicted_n == null || predicted_ms == null) return;
      totals.replies++;
      totals.prompt_n += prompt_n;
      totals.prompt_ms += prompt_ms;
      totals.predicted_n += predicted_n;
      totals.predicted_ms += predicted_ms;
    },
    /** The run's totals as a model-serving reading, or null when no reply was timed. */
    reading(model: string): ServingMeasurement | null {
      return totals.replies === 0 ? null : {
        task_kind: "model-serving", subject_id: model, outcome: "success",
        [SERVING_SERIES.promptTokens]: totals.prompt_n,
        [SERVING_SERIES.promptSeconds]: totals.prompt_ms / 1000,
        [SERVING_SERIES.generationTokens]: totals.predicted_n,
        [SERVING_SERIES.generationSeconds]: totals.predicted_ms / 1000,
      };
    },
  };
}
