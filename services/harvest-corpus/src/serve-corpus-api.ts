/** Start only the corpus native listener under its private parent-pipe lifetime. */
import { join } from "node:path";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { CorpusStartupSchema } from "./declare-corpus-contracts";
import { loadCorpusSettings } from "./load-corpus-settings";
import { createCorpusApp } from "./create-corpus-app";
import { resolveCorpusPaths, resolvePrivatePath } from "./write-corpus-parts";
import { captureCorpusFailure } from "./capture-corpus-failure";

export async function runCorpusApiServer() {
  return runHttpChild("TYPESCRIPT_API", captureCorpusFailure(), message => {
    const startup = CorpusStartupSchema.parse(message);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      start: async signal => {
        await resolveCorpusPaths(process.cwd(), startup.harvest, startup.directory);
        const settings = await loadCorpusSettings(startup.config_path === undefined
          ? join(process.cwd(), "config", "corpus-harvester", "harvest-corpus.json")
          : await resolvePrivatePath(process.cwd(), startup.config_path));
        if (startup.logging !== undefined) settings.logging.level = startup.logging.level;
        signal.throwIfAborted();
        const identity = ApiReadySchema.parse({
          event: "typescript_api_ready", nonce: startup.nonce, pid: process.pid, port: startup.server.port,
          group: "corpus", modules: enabledModules("corpus"), enabled: true,
        });
        const server = await serveApiApp(startup.server, createApiApp({
          identity, create: () => createCorpusApp({ root: process.cwd(), startup, settings }),
        }));
        return { server, ready: { ...identity, port: server.port } };
      },
    };
  });
}

if (import.meta.main) {
  try { await runCorpusApiServer(); }
  catch { process.exitCode = 2; }
}
