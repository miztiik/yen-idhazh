/** Replay named exchanges captured from the pinned native model, rejecting even one changed request byte. */
import { createHash } from "node:crypto";
import { z } from "zod";

const Recording = z.strictObject({
  build: z.string(),
  model_sha256: z.string(),
  exchanges: z.array(z.strictObject({
    path: z.enum(["/apply-template", "/completions"]),
    request_sha256: z.string(),
    response: z.record(z.string(), z.unknown()),
  })),
});

function canonical(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonical);
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, child]) => [key, canonical(child)]));
}

export async function recordedGuardrails() {
  return Recording.parse(await Bun.file(new URL("./guardrails-native-b12359.json", import.meta.url)).json());
}

export type NativeRecording = Awaited<ReturnType<typeof recordedGuardrails>>;

export function replayRecordedGuardrails(recording: NativeRecording) {
  let position = 0;
  return {
    get count() { return position; },
    async transport(url: string, payload: Record<string, unknown>, _timeout: number, signal?: AbortSignal) {
      signal?.throwIfAborted();
      const address = new URL(url);
      const key = createHash("sha256").update(JSON.stringify(canonical(payload))).digest("hex");
      const exchange = recording.exchanges[position++];
      if (address.origin !== "http://127.0.0.1:8080" || exchange?.path !== address.pathname || exchange.request_sha256 !== key) {
        throw new Error(`Native judge request ${position} differs from the recorded boundary (${key})`);
      }
      return structuredClone(exchange.response);
    },
  };
}
