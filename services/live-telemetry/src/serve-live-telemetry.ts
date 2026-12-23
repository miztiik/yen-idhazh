/** Start the live telemetry API under its shared private-pipe lifetime. */
import { join } from "node:path";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { captureLiveFailure, LiveTaskError } from "./capture-live-failure";
import { createLiveApp } from "./create-live-app";
import { LIVE_CONFIG_PATH, loadLiveConfig } from "./load-live-config";
import { LiveApiStartupSchema, readLiveApiIdentity } from "./read-live-startup";
import { createGitRunner } from "./run-git";

export function runLiveServer() {
  return runHttpChild("TYPESCRIPT_API", captureLiveFailure(), message => {
    const startup = LiveApiStartupSchema.parse(message);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      start: async signal => {
        const root = process.cwd();
        const config = await loadLiveConfig(join(root, LIVE_CONFIG_PATH));
        const identity = readLiveApiIdentity(startup, process.pid);
        signal.throwIfAborted();
        try {
          const server = await serveApiApp(startup.server, createApiApp({
            identity,
            create: cancellation => createLiveApp({
              config, root,
              git: createGitRunner({ root, timeoutMs: config.git_timeout_ms, signal: cancellation }),
              record: { stateRoot: startup.state_root, deliver: startup.deliver },
            }),
          }));
          return { server, ready: { ...identity, port: server.port } };
        } catch (error) {
          throw new LiveTaskError("TYPESCRIPT_API_BIND_FAILED", "Live telemetry loopback listener could not start", error);
        }
      },
    };
  });
}

if (import.meta.main) {
  try {
    await runLiveServer();
  } catch {
    process.exitCode = 2;
  }
}
