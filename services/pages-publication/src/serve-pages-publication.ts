/** Start the publication API under its shared private-pipe lifetime. */
import { join } from "node:path";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { capturePagesFailure, PagesTaskError } from "./capture-pages-failure";
import { createGitRunner } from "./compare-published-code";
import { createGhRunner } from "./create-gh-evidence-source";
import { createPagesApp } from "./create-pages-app";
import { loadPagesConfig, PAGES_CONFIG_PATH } from "./load-pages-config";
import { PagesApiStartupSchema, readPagesApiIdentity } from "./read-pages-startup";

export function runPagesServer() {
  return runHttpChild("TYPESCRIPT_API", capturePagesFailure(), message => {
    const startup = PagesApiStartupSchema.parse(message);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      start: async signal => {
        const root = process.cwd();
        const config = await loadPagesConfig(join(root, PAGES_CONFIG_PATH));
        const identity = readPagesApiIdentity(startup, process.pid);
        signal.throwIfAborted();
        try {
          const server = await serveApiApp(startup.server, createApiApp({
            identity,
            create: cancellation => createPagesApp({
              config,
              gh: createGhRunner({ timeoutMs: config.github_timeout_ms, signal: cancellation }),
              git: createGitRunner({ root, timeoutMs: config.git_timeout_ms, signal: cancellation }),
              record: { root, stateRoot: startup.state_root, deliver: startup.deliver },
            }),
          }));
          return { server, ready: { ...identity, port: server.port } };
        } catch (error) {
          throw new PagesTaskError("TYPESCRIPT_API_BIND_FAILED", "Publication loopback listener could not start", error);
        }
      },
    };
  });
}

if (import.meta.main) {
  try {
    await runPagesServer();
  } catch {
    process.exitCode = 2;
  }
}
