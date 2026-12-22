/** Verify the trusted startup, then serve the one Gardener role over the shared Hono lifetime. */
import { isDeepStrictEqual } from "node:util";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { captureGardenerFailure, GardenerTaskError } from "./capture-gardener-failure";
import { createGardenerApp } from "./create-gardener-app";
import { loadGardenerRoutes } from "./load-gardener-routes";
import { readGardenerServiceSettings } from "./read-gardener-service-settings";
import { GardenerListenerStartupSchema, readGardenerApiIdentity } from "./read-gardener-startup";

export function runGardenerServer() {
  const failure = captureGardenerFailure();
  return runHttpChild("TYPESCRIPT_API", failure, message => {
    const { lease, ...startup } = GardenerListenerStartupSchema.parse(message);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      async start(signal) {
        const root = process.cwd();
        const settings = await (async () => {
          try {
            // The address is a committed value: the owner's startup must be the listener the map declares.
            if (!isDeepStrictEqual(startup.server, await loadHonoSettings(root, "gardener"))) {
              throw new Error("Gardener startup listener differs from the committed listener map");
            }
            return await readGardenerServiceSettings(root);
          } catch (error) {
            signal.throwIfAborted();
            throw new GardenerTaskError("INPUT", error);
          }
        })();
        signal.throwIfAborted();
        // Only the routes of this role are loaded: a process started for one job brings in nothing of another's.
        const routes = await loadGardenerRoutes(startup.role);
        const identity = readGardenerApiIdentity(startup, process.pid);
        const server = await serveApiApp(startup.server, createApiApp({
          identity,
          create: () => createGardenerApp({ root, startup, lease, settings, routes }),
        }));
        return { server, ready: { ...identity, port: server.port } };
      },
    };
  });
}

if (import.meta.main) {
  try { await runGardenerServer(); }
  catch { process.exitCode = 2; }
}
