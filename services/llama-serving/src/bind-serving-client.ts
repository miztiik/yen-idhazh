/** Admit a trusted task subprocess to the configured leased llama serving listener. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { OperationMetadataSchema, type OperationMetadata } from "@idhazh/common-contracts";
import { LlamaRuntimeReleaseSchema, ModelObservationSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { apiOrigin, selectHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { z } from "zod";
import { createServingClient } from "./create-serving-client";
import { SERVING_API_VERSION } from "./declare-serving-api";
import { ServingLimitsSchema } from "./load-serving-settings";

export const SERVING_BINDING_ENV = "IDHAZH_LLAMA_SERVING";
export const ServingBindingSchema = z.strictObject({
  version: z.literal(SERVING_API_VERSION),
  lease: z.string().regex(/^[a-f0-9]{64}$/u),
  model_observation: ModelObservationSchema,
  llama_cpp_release: LlamaRuntimeReleaseSchema,
  model_process: z.strictObject({ pid: z.int().positive(), start_ticks: z.string().regex(/^\d+$/u) }),
  context: OperationMetadataSchema,
  timeout_ms: z.int().positive().max(2_147_483_647),
  limits: ServingLimitsSchema,
});
export type ServingBinding = z.infer<typeof ServingBindingSchema>;

export function readServingBinding(env: Readonly<Record<string, string | undefined>> = process.env) {
  const raw = env[SERVING_BINDING_ENV];
  if (raw === undefined) throw new Error("Run this command inside the job-local llama serving task");
  try { return ServingBindingSchema.parse(JSON.parse(raw)); }
  catch { throw new Error("The private job-local serving binding is invalid"); }
}

export function createBoundServingClient(input: {
  root: string;
  signal?: AbortSignal | undefined;
  context?: OperationMetadata | undefined;
  env?: Readonly<Record<string, string | undefined>> | undefined;
}) {
  const binding = readServingBinding(input.env);
  const settings = selectHonoSettings(JSON.parse(readFileSync(join(input.root, "config", "hono-server.json"), "utf8")), "llama-serving");
  return {
    binding,
    client: createServingClient({
      origin: apiOrigin(settings), lease: binding.lease, timeoutMs: binding.timeout_ms, limits: binding.limits,
      signal: input.signal ?? new AbortController().signal, context: input.context ?? binding.context,
    }),
  };
}
