/** Verify the trusted startup before serving the private Publisher over the shared Hono lifetime. */
import { isDeepStrictEqual } from "node:util";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { capturePublisherFailure, PublisherTaskError } from "./capture-publisher-failure";
import { createPublisherApp } from "./create-publisher-app";
import { preparePublisherStartup } from "./prepare-publisher-startup";
import { loadDigestPublisherSettings } from "./read-digest-publisher-settings";
import { PublisherListenerStartupSchema } from "./read-publisher-startup";

export function runDigestPublisherServer() {
  const failure = capturePublisherFailure();
  return runHttpChild("TYPESCRIPT_API", failure, message => {
    const { lease, ...startup } = PublisherListenerStartupSchema.parse(message);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      async start(signal) {
        const root = process.cwd();
        const control = { deadline: performance.now() + startup.server.supervision.readiness_timeout_ms, signal };
        const { prepared, http } = await (async () => {
          try {
            const settings = await loadDigestPublisherSettings({
              repository: root, revision: startup.revision, control, listener: true,
            });
            if (!isDeepStrictEqual(startup.server, settings.server)) {
              throw new Error("Publisher startup listener differs from the committed listener map");
            }
            const prepared = await preparePublisherStartup({
              root, startup, pid: process.pid, control, limits: settings.limits,
            });
            return { prepared, http: settings.http };
          } catch (error) {
            signal.throwIfAborted();
            throw new PublisherTaskError("INPUT", error);
          }
        })();
        signal.throwIfAborted();
        const server = await serveApiApp(startup.server, createApiApp({
          identity: prepared.identity,
          create: signal => createPublisherApp({ prepared, lease, settings: http, signal }),
        }));
        return { server, ready: { ...prepared.identity, port: server.port } };
      },
    };
  });
}

if (import.meta.main) {
  try { await runDigestPublisherServer(); }
  catch { process.exitCode = 2; }
}
