/** Serve a verified scorer until its owning task closes the startup pipe. */
import { isDeepStrictEqual } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { createFaithfulnessApp } from "./create-faithfulness-app";
import { GROUP, readIdentity, scorerFailure, Startup } from "./declare-faithfulness-api";
import { loadFaithfulnessModel } from "./load-faithfulness-model";
import { readFaithfulnessAsset } from "./read-faithfulness-assets";
import { writeFaithfulnessEvent } from "./write-faithfulness-event";

if (import.meta.main) {
  const failure = scorerFailure();
  try {
    await runHttpChild("TYPESCRIPT_API", failure, raw => {
      const startup = Startup.parse(raw);
      return {
        shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
        async start(signal) {
          const root = process.cwd();
          const { assets } = startup;
          const serverSettings = await loadHonoSettings(root, GROUP);
          if (!isDeepStrictEqual(startup.server, serverSettings)) {
            throw failure.create("FAITHFULNESS_SETTINGS_CHANGED", "Scorer listener settings changed");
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
          const identity = readIdentity(startup, process.pid);
          const server = await serveApiApp(serverSettings, createApiApp({
            identity, create: () => createFaithfulnessApp(model, startup, new URL(apiOrigin(serverSettings)).host),
          }));
          writeFaithfulnessEvent("faithfulness-scorer.lifecycle", startup.run.context, { outcome: "ready" });
          return { server, ready: identity };
        },
      };
    });
    process.exit(0);
  } catch (error) {
    writeFaithfulnessEvent("faithfulness-scorer.lifecycle", createRootContext(), {
      outcome: "failed", code: failure.capture(error).code,
    });
    process.exit(1);
  }
}
