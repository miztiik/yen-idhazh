/** Start the native assembly Top stories application under its shared private-pipe lifetime. */
import { join } from "node:path";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { loadTopStoriesConfig } from "./load-top-stories-config";
import { createTopStoriesApp } from "./create-top-stories-app";
import { captureTopStoriesFailure, TopStoriesApiError } from "./capture-top-stories-failure";
import { readTopStoriesApiIdentity, TopStoriesApiStartupSchema } from "./read-top-stories-startup";

export function runTopStoriesApiServer() {
  return runHttpChild("TYPESCRIPT_API", captureTopStoriesFailure(), message => {
    const startup = TopStoriesApiStartupSchema.parse(message);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      start: async signal => {
        const configPath = startup.config_path === undefined
          ? join(process.cwd(), "config", "top-stories.json")
          : join(process.cwd(), startup.config_path);
        const config = await loadTopStoriesConfig(configPath);
        const identity = readTopStoriesApiIdentity(startup, process.pid);
        signal.throwIfAborted();
        try {
          const server = await serveApiApp(startup.server, createApiApp({
            identity,
            create: () => createTopStoriesApp({ config }),
          }));
          return { server, ready: { ...identity, port: server.port } };
        } catch (error) {
          throw new TopStoriesApiError("TYPESCRIPT_API_BIND_FAILED", "Top stories loopback listener could not start", error);
        }
      },
    };
  });
}

if (import.meta.main) {
  try {
    await runTopStoriesApiServer();
  } catch {
    process.exitCode = 2;
  }
}
