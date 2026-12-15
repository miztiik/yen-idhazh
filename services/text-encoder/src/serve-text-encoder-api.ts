/** Serve one verified model until the owning task closes its private stdin. */
import { isDeepStrictEqual } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { runHttpChild } from "@idhazh/serve-pipeline-apis/child";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { createEncoderApp } from "./create-encoder-app";
import { emitEncoderEvent } from "./create-encoder-event";
import { ENCODER_GROUP, ENCODER_VERSION } from "./declare-encoder-contracts";
import { loadEncoderConfig } from "./load-encoder-config";
import { loadEncoderModel } from "./load-encoder-model";
import { loadVerifierModel } from "./load-verifier-model";
import { encoderFailurePolicy, EncoderStartupSchema, EncoderTaskError, readEncoderApiIdentity } from "./read-encoder-startup";
import { EncoderAssetError } from "./verify-encoder-assets";

export function serveTextEncoder() {
  return runHttpChild("TYPESCRIPT_API", encoderFailurePolicy(), message => {
    const startup = EncoderStartupSchema.parse(message);
    const context = startup.run.context;
    const lifecycle = (phase: "started" | "ready" | "stopped" | "verifying-assets") =>
      emitEncoderEvent("text-encoder.lifecycle", { version: ENCODER_VERSION, phase }, context);
    const failure = (code: "STARTUP_FAILED" | "SHUTDOWN_FAILED") =>
      emitEncoderEvent("text-encoder.lifecycle", { version: ENCODER_VERSION, phase: "failed", code }, context);
    return {
      shutdownTimeoutMs: startup.server.supervision.shutdown_timeout_ms,
      start: async signal => {
        lifecycle("started");
        try {
          const [serverSettings, config] = await Promise.all([
            loadHonoSettings(process.cwd(), ENCODER_GROUP), loadEncoderConfig(startup),
          ]);
          if (!isDeepStrictEqual(startup.server, serverSettings)
            || !isDeepStrictEqual(startup.encoder, config.identity)
            || startup.lease.length !== config.settings.lease_bytes * 2) {
            throw new EncoderTaskError("ENCODER_STARTUP_IDENTITY");
          }
          if (config.settings.logging.level === "DEBUG") lifecycle("verifying-assets");
          signal.throwIfAborted();
          const model = await loadEncoderModel(config.preset, config.assets);
          let verifierModel = null;
          try {
            if (config.verifier !== null) {
              signal.throwIfAborted();
              try {
                verifierModel = await loadVerifierModel(
                  config.verifier.preset,
                  config.verifier.identity,
                  config.verifier.assets,
                );
              } catch (verifierError) {
                if (!(verifierError instanceof EncoderAssetError) || verifierError.code !== "ASSETS_MISSING") {
                  throw verifierError;
                }
              }
            }
          } catch (error) {
            try { await model.close(); }
            catch (cleanup) { throw new AggregateError([error, cleanup], "Encoder startup cleanup failed"); }
            throw error;
          }
          const identity = readEncoderApiIdentity(startup, process.pid);
          let app;
          try {
            signal.throwIfAborted();
            app = createApiApp({ identity, create: () => createEncoderApp({
              settings: config.settings, encoder: config.identity, lease: startup.lease, context, model,
              verifierModel,
              host: new URL(apiOrigin(serverSettings)).host,
            }) });
          } catch (error) {
            const results = await Promise.allSettled([model.close(), verifierModel?.close()]);
            const cleanupErrors = results.flatMap(res => res.status === "rejected" ? [res.reason] : []);
            if (cleanupErrors.length > 0) {
              throw new AggregateError([error, ...cleanupErrors], "Encoder startup cleanup failed");
            }
            throw error;
          }
          const server = await serveApiApp(serverSettings, app);
          lifecycle("ready");
          let stop: Promise<void> | undefined;
          return { ready: { ...identity, port: server.port }, server: {
            stop(force?: boolean) {
              if (force && stop !== undefined) return server.stop(true);
              return stop ??= server.stop(force).then(() => lifecycle("stopped"), error => {
                failure("SHUTDOWN_FAILED");
                throw error;
              });
            },
          } };
        } catch (error) {
          failure("STARTUP_FAILED");
          if (error instanceof EncoderAssetError) throw new EncoderTaskError(error.code, error);
          throw error;
        }
      },
    };
  });
}

if (import.meta.main) {
  try {
    await serveTextEncoder();
    // A disposed native session can still leave runtime handles; the owned work has drained.
    process.exit(0);
  }
  catch {
    emitEncoderEvent("text-encoder.lifecycle",
      { version: ENCODER_VERSION, phase: "failed", code: "TASK_FAILED" }, createRootContext());
    process.exit(2);
  }
}
