/** Feed existing recorded native responses through the real typed serving client's wire boundary. */
import { join } from "node:path";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { LLAMA_SERVING_CONTRACT_VERSION, ModelObservationSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { createServingClient } from "@idhazh/llama-serving/client";
import { ServingApiError, servingPath } from "@idhazh/llama-serving/contracts";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { createDigestModelExchange } from "../src/digest-model-exchange";
import type { DigestServing } from "../src/read-digest-serving-model";

const origin = "http://127.0.0.1:8080";
const routeNames = new Map([
  [servingPath("render"), "/apply-template"], [servingPath("tokenize"), "/tokenize"],
  [servingPath("complete"), "/v1/chat/completions"], [servingPath("slots"), "/slots"],
]);
export const recordedDigestRelease = { build: "b12359", asset: "llama-b12359-bin-ubuntu-x64.tar.gz", sha256: "d".repeat(64) };

export type RecordedDigestTransport = (
  url: string, payload: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal,
) => Promise<unknown>;

export function recordedModelClient(
  transport: RecordedDigestTransport = async () => { throw new Error("Unrecorded serving call"); },
  options: { ready?: unknown; timeoutMs?: number } = {},
) {
  const timeoutMs = options.timeoutMs ?? 5_000;
  return createServingClient({
    origin, lease: "recorded", timeoutMs, context: createRootContext(), signal: new AbortController().signal,
    limits: { max_request_bytes: 1_048_576, max_response_bytes: 1_048_576, body_read_timeout_ms: timeoutMs },
  }, async (url, init) => {
    const request = new Request(url, { ...init, body: init.body ?? null });
    const incoming = readTraceContext({ traceparent: request.headers.get("traceparent")! });
    const headers = writeTraceContext(createChildContext(incoming!));
    try {
      if (url.pathname === servingPath("readiness")) return Response.json(options.ready, { headers });
      const path = routeNames.get(url.pathname);
      if (path === undefined) throw new Error("Unrecorded serving route");
      const recorded = await transport(`${origin}${path}`, init.body === undefined ? {} : JSON.parse(init.body),
        timeoutMs, init.signal);
      return Response.json(recorded, { headers });
    } catch (error) {
      if (request.signal.aborted) throw request.signal.reason;
      const failure = error instanceof ServingApiError ? error :
        new ServingApiError(error instanceof DOMException && error.name === "TimeoutError" ? "MODEL_TIMED_OUT" : "MODEL_UNREACHABLE");
      return Response.json({
        code: failure.code, prompt_tokens: failure.prompt_tokens, context_tokens: failure.context_tokens,
      }, { status: failure.status, headers });
    }
  });
}

export async function recordedDigestServing(root: string, transport?: RecordedDigestTransport, options: {
  configRoot?: string; contextTokens?: number; chatTemplate?: string | null; timeoutMs?: number;
  observation?: DigestServing["binding"]["model_observation"];
  readyOverride?: unknown;
} = {}): Promise<DigestServing> {
  const authorityRoot = join(root, "config");
  const preset = await readServingPreset({ configRoot: options.configRoot ?? authorityRoot, authorityRoot });
  const observation = options.observation ?? ModelObservationSchema.parse({
    version: LLAMA_SERVING_CONTRACT_VERSION, models_file: preset.models_file, model_id: preset.entry.id,
    preset_sha256: preset.preset_sha256,
    files: preset.files.map((file, index) => ({
      ...file, revision: "a".repeat(40), byte_count: 100,
      content_id: { kind: "sha256", digest: (index + 1).toString(16).padStart(64, "0") },
    })),
  });
  return {
    binding: { model_observation: observation, llama_cpp_release: recordedDigestRelease },
    client: recordedModelClient(transport, {
      timeoutMs: options.timeoutMs ?? preset.request_timeout_ms,
      ready: options.readyOverride ?? {
        model_id: observation.model_id, preset_sha256: observation.preset_sha256,
        weights_sha256: observation.files[0]!.content_id.digest, runtime_build: recordedDigestRelease.build,
        context_tokens: options.contextTokens ?? 32768, slots: 1, chat_template: options.chatTemplate ?? "recorded model template",
      },
    }),
  };
}

export async function recordedDigestExchange(root: string, transport?: RecordedDigestTransport) {
  return createDigestModelExchange(root, await recordedDigestServing(root, transport));
}
