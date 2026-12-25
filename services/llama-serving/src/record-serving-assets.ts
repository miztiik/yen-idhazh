/** Record how an observed selection or verification ended without logging the assets or their locations. */
import { createCloudEvent, createRootContext, type OperationMetadata } from "@idhazh/common-contracts";
import { recordEventLine } from "@idhazh/serve-pipeline-apis/event-line";
import { z } from "zod";
import { SERVING_EVENT_SOURCE } from "./declare-event-source";
import { SERVING_API_VERSION } from "./declare-serving-api";

const AssetOutcome = z.strictObject({
  version: z.literal(SERVING_API_VERSION),
  step: z.enum(["observe", "prepare", "verify"]),
  outcome: z.enum(["completed", "failed", "cancelled"]),
  code: z.enum(["MODEL_SOURCE_MOVED", "ASSET_STEP_FAILED"]).nullable(),
  elapsed_ms: z.number().nonnegative(),
});

export async function recordServingAssets<T>(input: {
  step: z.infer<typeof AssetOutcome>["step"];
  context?: OperationMetadata | undefined;
  signal: AbortSignal;
  execute: () => Promise<T>;
}): Promise<T> {
  const started = performance.now();
  const context = input.context ?? createRootContext();
  const emit = (outcome: z.infer<typeof AssetOutcome>["outcome"], code: z.infer<typeof AssetOutcome>["code"]) => {
    console.error(recordEventLine(createCloudEvent({
      source: SERVING_EVENT_SOURCE,
      type: "llama-serving.assets",
      context,
      data: { version: SERVING_API_VERSION, step: input.step, outcome, code, elapsed_ms: performance.now() - started },
      parseData: value => AssetOutcome.parse(value),
    })));
  };
  try {
    input.signal.throwIfAborted();
    const result = await input.execute();
    emit("completed", null);
    return result;
  } catch (error) {
    if (input.signal.aborted) emit("cancelled", null);
    else emit("failed", error instanceof Error && "code" in error && error.code === "MODEL_SOURCE_MOVED"
      ? "MODEL_SOURCE_MOVED" : "ASSET_STEP_FAILED");
    throw error;
  }
}
