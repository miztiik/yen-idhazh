/** How far has a running completion got? Log the slot's read and written counts until it settles. */
import { setTimeout as sleep } from "node:timers/promises";
import { createCloudEvent } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { z } from "zod";
import { SERVING_EVENT_SOURCE } from "./declare-event-source";
import { SERVING_API_VERSION, SERVING_ROUTES } from "./declare-serving-api";
import type { ReadModelSlotsResponse } from "./declare-serving-api";

const Progress = z.strictObject({
  version: z.literal(SERVING_API_VERSION),
  operation: z.literal(SERVING_ROUTES.complete.name),
  elapsed_ms: z.number().nonnegative(),
  prompt_tokens_processed: z.int().nonnegative(),
  tokens_decoded: z.int().nonnegative(),
});

export async function reportCompletionProgress<T>(input: {
  intervalMs: number;
  context: OperationMetadata;
  signal: AbortSignal;
  readSlots: (signal: AbortSignal) => Promise<ReadModelSlotsResponse>;
  complete: () => Promise<T>;
}): Promise<T> {
  const started = performance.now();
  const settled = new AbortController();
  const signal = AbortSignal.any([input.signal, settled.signal]);
  async function report() {
    while (!signal.aborted) {
      try {
        await sleep(input.intervalMs, undefined, { signal });
        const slot = await input.readSlots(AbortSignal.any([signal, AbortSignal.timeout(input.intervalMs)]));
        if (slot?.state !== "processing" || signal.aborted) continue;
        const { traceId, spanId, links } = input.context;
        writeEventLine(createCloudEvent({
          source: SERVING_EVENT_SOURCE,
          type: "llama-serving.progress",
          context: { traceId, spanId, links },
          data: {
            version: SERVING_API_VERSION, operation: SERVING_ROUTES.complete.name,
            elapsed_ms: performance.now() - started,
            prompt_tokens_processed: slot.prompt_tokens_processed, tokens_decoded: slot.tokens_decoded,
          },
          parseData: value => Progress.parse(value),
        }));
      } catch { /* A missed reading is skipped; the completion decides the outcome. */ }
    }
  }
  const reporting = report();
  try { return await input.complete(); }
  finally {
    settled.abort();
    await reporting;
  }
}
