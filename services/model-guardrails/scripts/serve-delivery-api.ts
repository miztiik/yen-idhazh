/** Start the model-guardrails data-delivery Hono server on serve-pipeline-apis group `delivery`. */
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { DeliveryPathSchema, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { ApiHostStartupSchema, ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { createGuardrailsDeliveryApp } from "../src/create-delivery-app";
import { guardrailsFailurePolicy } from "./serve-guardrails-api";

export const GuardrailsDeliveryStartupSchema = z.strictObject({
  ...ApiHostStartupSchema.shape,
  group: z.literal("delivery"),
  nonce: z.uuid(),
  permitted_paths: z.array(DeliveryPathSchema).min(1),
});

export function runGuardrailsDeliveryServer() {
  const failure = guardrailsFailurePolicy();
  return runHttpChild("TYPESCRIPT_API", failure, message => {
    const startup = GuardrailsDeliveryStartupSchema.parse(message);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      start: async signal => {
        const root = resolve(process.cwd());
        const [committerRaw, retryRaw] = await Promise.all([
          readFile(join(root, "config", "data-delivery.json"), "utf8"),
          readFile(join(root, "config", "push-retry.json"), "utf8"),
        ]);
        const committer = SafePersistDataCommitterSchema.parse(JSON.parse(committerRaw));
        const retry = JSON.parse(retryRaw);
        const identity = ApiReadySchema.parse({
          event: "typescript_api_ready",
          nonce: startup.nonce,
          pid: process.pid,
          port: startup.server.port,
          group: "delivery",
          modules: enabledModules("delivery"),
          enabled: true,
        });
        signal.throwIfAborted();
        const server = await serveApiApp(startup.server, createApiApp({
          identity,
          create: () => createGuardrailsDeliveryApp({
            repositoryRoot: root,
            permittedPaths: startup.permitted_paths,
            committer,
            retry,
          }),
        }));
        return { server, ready: { ...identity, port: server.port } };
      },
    };
  });
}

if (import.meta.main) {
  try {
    await runGuardrailsDeliveryServer();
  } catch {
    process.exitCode = 2;
  }
}
