/** Start the standardized data-delivery Hono application under serve-pipeline-apis group `delivery`. */
import { resolve } from "node:path";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { dataDeliveryFailurePolicy } from "./capture-delivery-failure";
import { createDataDeliveryApp } from "./create-delivery-app";
import { assertDeliveryStartupBound, DataDeliveryStartupSchema } from "./declare-delivery-contracts";
import { loadDataDeliveryConfig } from "./load-delivery-service-config";

export function runDataDeliveryServer() {
  const failure = dataDeliveryFailurePolicy();
  return runHttpChild("TYPESCRIPT_API", failure, message => {
    const startup = DataDeliveryStartupSchema.parse(message);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      start: async signal => {
        const root = resolve(process.cwd());
        const sourceRoot = resolve(root, startup.source_root);
        const loaded = await loadDataDeliveryConfig(root);
        assertDeliveryStartupBound(startup, loaded.service.max_control_bytes);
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
          create: appSignal => createDataDeliveryApp({
            identity,
            repositoryRoot: root,
            sourceRoot,
            permittedPaths: startup.permitted_paths,
            verifiedBatch: startup.verified_batch,
            config: loaded.service,
            committer: loaded.committer,
            retry: loaded.retry,
            signal: AbortSignal.any([signal, appSignal]),
          }),
        }));
        return { server, ready: { ...identity, port: server.port } };
      },
    };
  });
}

if (import.meta.main) {
  try {
    await runDataDeliveryServer();
  } catch {
    process.exitCode = 2;
  }
}
