/** Serve a verified scorer until its owning task closes the startup pipe. */
import { isDeepStrictEqual } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { createFaithfulnessApp } from "./create-faithfulness-app";
import { GROUP, readIdentity, scorerFailure, Startup } from "./declare-faithfulness-api";
import { loadFaithfulnessModel } from "./load-faithfulness-model";
import { loadFaithfulnessSettings } from "./load-faithfulness-settings";
import { readFaithfulnessAsset } from "./read-faithfulness-assets";
import { resolveFaithfulnessModelIdentity } from "./resolve-faithfulness-model";
import { writeFaithfulnessEvent } from "./write-faithfulness-event";

export function serveFaithfulnessApi() {
  const failure = scorerFailure();
  return runHttpChild("TYPESCRIPT_API", failure, raw => {
    const startup = Startup.parse(raw);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      async start(signal) {
        const root = process.cwd();
        const { assets } = startup;
        const [serverSettings, settings] = await Promise.all([
          loadHonoSettings(root, GROUP),
          loadFaithfulnessSettings(root, startup.settings_path),
        ]);
        if (!isDeepStrictEqual(startup.server, serverSettings)) {
          throw failure.create("FAITHFULNESS_SETTINGS_CHANGED", "Scorer listener settings changed");
        }
        let modelIdentity;
        try {
          modelIdentity = resolveFaithfulnessModelIdentity(settings, assets);
        } catch (error) {
          throw failure.create("FAITHFULNESS_SETTINGS_CHANGED", "Scorer asset settings changed", error);
        }
        const [graph, tokenizer] = await Promise.all([
          readFaithfulnessAsset(root, assets.graph, assets.graph_sha256),
          readFaithfulnessAsset(root, assets.tokenizer, assets.tokenizer_sha256),
        ]);
        signal.throwIfAborted();
        const model = await loadFaithfulnessModel(graph, tokenizer, assets.execution.threads);
        if (signal.aborted) {
          await model.close();
          signal.throwIfAborted();
        }
        const mergedSettings = {
          ...settings,
          execution: {
            ...settings.execution,
            threads: assets.execution.threads,
            max_request_bytes: assets.execution.max_request_bytes,
            request_timeout_ms: assets.execution.request_timeout_ms,
          },
        };
        const identity = readIdentity(startup, process.pid);
        const server = await serveApiApp(serverSettings, createApiApp({
          identity,
          create: () => createFaithfulnessApp({
            model,
            lease: startup.lease,
            host: new URL(apiOrigin(serverSettings)).host,
            context: startup.run.context,
            settings: mergedSettings,
            modelIdentity,
            serviceInstanceId: startup.nonce,
            pid: process.pid,
          }),
        }));
        writeFaithfulnessEvent("faithfulness-scorer.lifecycle", startup.run.context, { outcome: "ready" });
        let stopPromise: Promise<void> | undefined;
        return {
          ready: { ...identity, port: server.port },
          server: {
            stop(force?: boolean) {
              if (force && stopPromise !== undefined) return server.stop(true);
              return stopPromise ??= server.stop(force).then(() => {
                writeFaithfulnessEvent(
                  "faithfulness-scorer.lifecycle",
                  startup.run.context,
                  { outcome: "stopped" },
                );
              });
            },
          },
        };
      },
    };
  });
}

if (import.meta.main) {
  const failure = scorerFailure();
  try {
    await serveFaithfulnessApi();
    process.exit(0);
  } catch (error) {
    writeFaithfulnessEvent("faithfulness-scorer.lifecycle", createRootContext(), {
      outcome: "failed", code: failure.capture(error).code,
    });
    process.exit(1);
  }
}
