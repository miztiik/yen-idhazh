/** Serve the verified search model until the owning task closes its private stdin. */
import { isDeepStrictEqual } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { createSearchApp } from "./create-search-app";
import { emitSearchEvent } from "./create-search-event";
import { SEARCH_GROUP, SEARCH_VERSION } from "./declare-search-contracts";
import { loadSearchConfig } from "./load-search-config";
import { loadSearchModel } from "./load-search-model";
import { readSearchApiIdentity, searchFailurePolicy, SearchStartupSchema, SearchTaskError } from "./read-search-startup";
import { SearchAssetError } from "./verify-search-assets";

export function serveSearchEncoder() {
  return runHttpChild("TYPESCRIPT_API", searchFailurePolicy(), message => {
    const startup = SearchStartupSchema.parse(message);
    const context = startup.run.context;
    const failure = (code: "STARTUP_FAILED" | "SHUTDOWN_FAILED") =>
      emitSearchEvent("search-encoder.lifecycle", { version: SEARCH_VERSION, phase: "failed", code }, context);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      start: async signal => {
        const began = performance.now();
        emitSearchEvent("search-encoder.lifecycle", { version: SEARCH_VERSION, phase: "started" }, context);
        try {
          const [serverSettings, config] = await Promise.all([
            loadHonoSettings(process.cwd(), SEARCH_GROUP),
            loadSearchConfig({
              onVerifying: settings => {
                if (settings.logging.level === "DEBUG") {
                  emitSearchEvent("search-encoder.lifecycle", { version: SEARCH_VERSION, phase: "verifying-assets" }, context);
                }
              },
            }),
          ]);
          if (!isDeepStrictEqual(startup.server, serverSettings)
            || startup.lease.length !== config.settings.lease_bytes * 2) {
            throw new SearchTaskError("SEARCH_STARTUP_IDENTITY");
          }
          signal.throwIfAborted();
          const model = await loadSearchModel(config);
          const identity = readSearchApiIdentity(startup, process.pid);
          let app;
          try {
            signal.throwIfAborted();
            app = createApiApp({ identity, create: () => createSearchApp({
              settings: config.settings, model, lease: startup.lease, context,
              host: new URL(apiOrigin(serverSettings)).host,
            }) });
          } catch (error) {
            try { await model.close(); }
            catch (cleanup) { throw new AggregateError([error, cleanup], "Search encoder startup cleanup failed"); }
            throw error;
          }
          const server = await serveApiApp(serverSettings, app);
          emitSearchEvent("search-encoder.lifecycle", {
            version: SEARCH_VERSION, phase: "ready", encoder: model.identity,
            load_ms: performance.now() - began, rss_bytes: process.memoryUsage.rss(),
          }, context);
          let stop: Promise<void> | undefined;
          return { ready: { ...identity, port: server.port }, server: {
            stop(force?: boolean) {
              if (force && stop !== undefined) return server.stop(true);
              // Read before the model is disposed, while the memory the served work grew is still held.
              const rss_bytes = process.memoryUsage.rss();
              return stop ??= server.stop(force).then(
                () => emitSearchEvent("search-encoder.lifecycle",
                  { version: SEARCH_VERSION, phase: "stopped", rss_bytes }, context),
                error => {
                  failure("SHUTDOWN_FAILED");
                  throw error;
                },
              );
            },
          } };
        } catch (error) {
          failure("STARTUP_FAILED");
          if (error instanceof SearchAssetError) throw new SearchTaskError(error.code, error);
          throw error;
        }
      },
    };
  });
}

if (import.meta.main) {
  try {
    await serveSearchEncoder();
    // A disposed native session can still leave runtime handles; the owned work has drained.
    process.exit(0);
  }
  catch {
    emitSearchEvent("search-encoder.lifecycle",
      { version: SEARCH_VERSION, phase: "failed", code: "TASK_FAILED" }, createRootContext());
    process.exit(2);
  }
}
