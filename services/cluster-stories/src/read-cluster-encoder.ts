/** Admit only the startup-pinned encoder and its bounded, leased HTTP replies. */
import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeTraceContext } from "@idhazh/common-contracts";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { z } from "zod";
import {
  ENCODE_PATH, EncoderBindingSchema, EncoderHealthSchema, EncoderRefusalSchema, EncodeTextsResultSchema,
  HEALTH_PATH, LEASE_HEADER, SCHEMA_PATH, VERIFY_STORY_PAIRS_PATH, VERIFY_STORY_PAIRS_VERSION,
  VerifyStoryPairsResultSchema,
} from "./declare-encoder-client-contracts";
import type {
  EncoderBinding,
  StoryVerifierBatchOutcome,
  VerifyPairInput,
} from "./declare-encoder-client-contracts";
import { ClusterDeadlineError, ClusterEncoderError } from "./cluster-errors";
import { resolveClusterConfig } from "./load-cluster-settings";

const positive = z.int().positive();
const BatchBound = z.object({ components: z.object({ schemas: z.object({
  EncodeTextsRequest: z.object({ properties: z.object({ texts: z.object({ maxItems: positive }) }) }),
}) }) });
const EncoderBudget = z.object({
  max_work_tokens: positive,
  max_body_bytes: positive,
  max_verify_pairs: positive.default(64),
});
const ENCODER_SETTINGS_FILE = "config/text-encoder/settings.json";

export async function readEncoderBinding(root: string, preset: string, file: string) {
  try {
    const binding = EncoderBindingSchema.parse(JSON.parse(await readFile(file, "utf8")));
    if (binding.preset_file !== preset) throw new ClusterEncoderError("Encoder preset differs");
    const selected = resolve(await realpath(root), preset);
    if (await realpath(selected) !== selected
      || createHash("sha256").update(await readFile(selected)).digest("hex") !== binding.encoder.preset_sha256) {
      throw new ClusterEncoderError("Encoder preset differs");
    }
    return binding;
  } catch (error) {
    if (error instanceof ClusterEncoderError) throw error;
    throw new ClusterEncoderError("Invalid private encoder binding or preset");
  }
}

async function readEncoder(
  binding: EncoderBinding,
  path: typeof HEALTH_PATH | typeof SCHEMA_PATH | typeof ENCODE_PATH | typeof VERIFY_STORY_PAIRS_PATH,
  signal: AbortSignal, timeoutMs: number, body?: string, operation?: OperationMetadata,
) {
  if (timeoutMs <= 0) throw new ClusterDeadlineError("Encoder request deadline elapsed");
  try {
    const response = await fetch(new URL(path, binding.origin), {
      method: body === undefined ? "GET" : "POST",
      ...(body === undefined ? {} : { body }),
      redirect: "error", proxy: "",
      headers: {
        [LEASE_HEADER]: binding.lease, "accept-encoding": "identity", "cache-control": "no-store",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(operation === undefined ? {} : writeTraceContext(operation)),
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(Math.ceil(Math.min(timeoutMs, binding.request_timeout_ms)))]),
    });
    if (response.headers.get("cache-control") !== "no-store"
      || (response.headers.get("content-encoding") ?? "identity") !== "identity") {
      await response.body?.cancel();
      throw new ClusterEncoderError("Encoder response transport was refused");
    }
    const data = await readOwnedResponse(response, binding.max_response_bytes);
    if (response.status !== 200) {
      const refusal = EncoderRefusalSchema.parse(data);
      throw new ClusterEncoderError(`Encoder refused request: ${refusal.code}`);
    }
    return data;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ClusterEncoderError) throw error;
    throw new ClusterEncoderError("Encoder exchange failed");
  }
}

export async function verifyClusterEncoder(root: string, binding: EncoderBinding, signal: AbortSignal) {
  const health = EncoderHealthSchema.parse(await readEncoder(binding, HEALTH_PATH, signal, binding.request_timeout_ms));
  if (health.status !== "ready" || health.pid !== binding.pid || !isDeepStrictEqual(health.encoder, binding.encoder)) {
    throw new ClusterEncoderError("Cluster startup requires the owned encoder");
  }
  const schema = BatchBound.parse(await readEncoder(binding, SCHEMA_PATH, signal, binding.request_timeout_ms));
  const settings = EncoderBudget.parse(JSON.parse(await readFile(await resolveClusterConfig(root, ENCODER_SETTINGS_FILE), "utf8")));
  return {
    binding,
    bodyBytes: settings.max_body_bytes,
    batchTexts: Math.min(schema.components.schemas.EncodeTextsRequest.properties.texts.maxItems,
      Math.floor(settings.max_work_tokens / binding.encoder.max_tokens)),
    batchVerifyPairs: settings.max_verify_pairs,
    async encode(texts: string[], operation: OperationMetadata, signal: AbortSignal, remainingMs: number) {
      const data = await readEncoder(binding, ENCODE_PATH, signal, remainingMs, JSON.stringify({ texts }), operation);
      const result = EncodeTextsResultSchema.safeParse(data);
      if (!result.success || result.data.results.length !== texts.length
        || !isDeepStrictEqual(result.data.encoder, binding.encoder)) {
        throw new ClusterEncoderError("Encoder reply differs from its admitted inputs");
      }
      return result.data.results;
    },
    async verifyPairs(
      pairs: readonly VerifyPairInput[],
      budget: { maxPairs: number; maxMs: number },
      operation: OperationMetadata,
      signal: AbortSignal,
      remainingMs: number,
    ): Promise<StoryVerifierBatchOutcome> {
      if (remainingMs <= 0) throw new ClusterDeadlineError("Encoder request deadline elapsed");
      const callBudgetMs = Math.min(remainingMs, budget.maxMs);
      if (callBudgetMs <= 0) {
        return {
          version: VERIFY_STORY_PAIRS_VERSION,
          status: "budget_exhausted",
          verifier: null,
          results: pairs.map(() => ({ status: "budget_exhausted" as const, tokens_in: 0 })),
          work: { tokens_in: 0, successful_texts: 0, forwards: 0, model_seconds: 0, elapsed_ms: 0, skips: pairs.length },
        };
      }
      const stage2Limit = AbortSignal.timeout(Math.ceil(Math.min(remainingMs, callBudgetMs + 2000)));
      let data: unknown;
      try {
        data = await readEncoder(
          binding,
          VERIFY_STORY_PAIRS_PATH,
          AbortSignal.any([signal, stage2Limit]),
          remainingMs,
          JSON.stringify({
            pairs,
            max_verified_pairs: budget.maxPairs,
            max_verify_ms: Math.max(1, Math.floor(callBudgetMs)),
          }),
          operation,
        );
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof ClusterEncoderError && error.message.includes("NOT_FOUND")) {
          return VerifyStoryPairsResultSchema.parse({
            version: VERIFY_STORY_PAIRS_VERSION,
            status: "unavailable",
            verifier: null,
            results: pairs.map(() => ({ status: "unavailable" as const, tokens_in: 0 })),
            work: { tokens_in: 0, successful_texts: 0, forwards: 0, model_seconds: 0, elapsed_ms: 0, skips: pairs.length },
          });
        }
        if (stage2Limit.aborted && remainingMs > budget.maxMs) {
          return {
            version: VERIFY_STORY_PAIRS_VERSION,
            status: "budget_exhausted",
            verifier: null,
            results: pairs.map(() => ({ status: "budget_exhausted" as const, tokens_in: 0 })),
            work: { tokens_in: 0, successful_texts: 0, forwards: 0, model_seconds: 0, elapsed_ms: 0, skips: pairs.length },
          };
        }
        throw error;
      }
      const result = VerifyStoryPairsResultSchema.safeParse(data);
      if (!result.success || result.data.results.length !== pairs.length) {
        throw new ClusterEncoderError("Verifier reply differs from its admitted pair inputs");
      }
      return result.data;
    },
  };
}
type VerifiedClusterEncoder = Awaited<ReturnType<typeof verifyClusterEncoder>>;
export type ClusterEncoder = Omit<VerifiedClusterEncoder, "batchVerifyPairs" | "verifyPairs"> & {
  batchVerifyPairs?: number;
  verifyPairs?: VerifiedClusterEncoder["verifyPairs"];
};
