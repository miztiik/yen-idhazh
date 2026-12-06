/** What is the dedicated loopback judge's model slot doing right now? */
import { z } from "zod";
import type { JudgeSlot } from "./declare-judge-progress";
import { assertNoAmbientProxy } from "./load-model-runtime";

// A single-slot monitoring reply is small; never buffer a debug dump.
const MAX_SLOT_STATUS_BYTES = 16 * 1024;
const CountSchema = z.int().nonnegative();
const NativeSlotsSchema = z.tuple([z.discriminatedUnion("is_processing", [
  z.object({ is_processing: z.literal(false) }),
  z.object({
    is_processing: z.literal(true),
    id_task: CountSchema,
    n_prompt_tokens_processed: CountSchema,
    next_token: z.tuple([z.object({ n_decoded: CountSchema })]),
  }),
])]);

export type SlotStatusFetch = (url: URL, init: RequestInit) => Promise<Response>;

async function readSlotBody(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<unknown> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let doneReading = false;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) {
        doneReading = true;
        break;
      }
      size += value.byteLength;
      if (size > MAX_SLOT_STATUS_BYTES) throw new Error("Judge slot status exceeds its byte limit");
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)));
  } finally {
    if (!doneReading) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function readJudgeSlot(
  baseUrl: string,
  timeoutMs: number,
  signal: AbortSignal,
  get: SlotStatusFetch = fetch,
): Promise<JudgeSlot | null> {
  try {
    const url = new URL("/slots", baseUrl);
    if (!["http:", "https:"].includes(url.protocol) ||
        !["127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password) return null;
    assertNoAmbientProxy();
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const response = await get(url, { signal: deadline, redirect: "error", cache: "no-store" });
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => undefined);
      return null;
    }
    const [slot] = NativeSlotsSchema.parse(await readSlotBody(response.body, deadline));
    return slot.is_processing ? {
      state: "processing",
      task_id: slot.id_task,
      prompt_tokens_processed: slot.n_prompt_tokens_processed,
      tokens_decoded: slot.next_token[0].n_decoded,
    } : { state: "idle" };
  } catch {
    return null;
  }
}
