/** Start the prepared-only Similarity operation in its verified owned process. */
import { z } from "zod";
import { createBoundServingClient, SERVING_BINDING_ENV, ServingBindingSchema } from "@idhazh/llama-serving/binding";
import { requirePreparedServing } from "@idhazh/model-guardrails/bound-model";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { ApiHostStartupSchema, ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { createSimilarityJudgeApp } from "../src/create-similarity-judge-app";
import { SimilarityStartupSchema } from "../src/declare-similarity-shard";
import { similarityChildFailures } from "../src/similarity-child-failures";
import { prepareSimilarityJudge } from "../src/score-prepared-pairs";

export const SimilarityHostStartupSchema = z.strictObject({
  ...ApiHostStartupSchema.shape,
  group: z.literal("similarity-judge"),
  nonce: z.uuid(),
  prepared: SimilarityStartupSchema,
  serving: ServingBindingSchema,
});
export { similarityChildFailures };

if (import.meta.main) {
  try {
    await runHttpChild("TYPESCRIPT_API", similarityChildFailures(), message => {
      const startup = SimilarityHostStartupSchema.parse(message);
      return {
        shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
        start: async signal => {
          const root = process.cwd();
          const client = await requirePreparedServing(root, startup.prepared.model, createBoundServingClient({
            root, signal, context: startup.run.context, env: { [SERVING_BINDING_ENV]: JSON.stringify(startup.serving) },
          }));
          const worker = await prepareSimilarityJudge(root, startup.prepared, client.complete);
          const identity = ApiReadySchema.parse({
            event: "typescript_api_ready", nonce: startup.nonce, pid: process.pid, port: startup.server.port,
            group: startup.group, modules: enabledModules(startup.group), enabled: true,
          });
          signal.throwIfAborted();
          const server = await serveApiApp(startup.server, createApiApp({
            identity, create: () => createSimilarityJudgeApp(worker),
          }));
          return { server, ready: { ...identity, port: server.port } };
        },
      };
    });
  } catch { process.exitCode = 2; }
}
