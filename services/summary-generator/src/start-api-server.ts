/** Which committed settings start the independent Bun summary listener? */
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { createSummaryApp } from "./api/create-summary-app.js";
import { type SummaryHandlerOptions } from "./api/serve-http-api.js";
import { generatorRepositoryRoot, loadGeneratorConfig } from "./config/load-generator-config.js";
import { createBoundServingClient, loadModelRuntime, readServingBinding } from "./config/load-model-runtime.js";
import { SUMMARY_GENERATOR_EVENT_SOURCE } from "./declare-event-source.js";

// The caller that writes its own listener log prints through the same recorder as every other process.
export { recordEventLine } from "@idhazh/serve-pipeline-apis/event-line";

export function serveSummaryApi(options: SummaryHandlerOptions) {
  // Idle timeout 0: the handler's body and selected-model deadlines bound each request.
  return serveApiApp(
    { hostname: options.config.hostname, port: options.config.port, idle_timeout_seconds: 0 },
    createApiApp({
      name: "summary-generator", create: () => createSummaryApp(options),
      ...(options.writeEvent === undefined ? {} : { writeEvent: options.writeEvent }),
    }),
  );
}

export async function startSummaryApi(options: {
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  writeEvent?: SummaryHandlerOptions["writeEvent"];
} = {}) {
  const env = options.env ?? process.env;
  const root = generatorRepositoryRoot;
  const runtime = await loadModelRuntime(readServingBinding(env), env.CONFIG_ROOT);
  options.signal?.throwIfAborted();
  return serveSummaryApi({
    ...loadGeneratorConfig(), runtime, writeEvent: options.writeEvent,
    connectModel: (context, signal) => createBoundServingClient({
      root, context, env,
      signal: options.signal === undefined ? signal : AbortSignal.any([signal, options.signal]),
    }).client,
  });
}

if (import.meta.main) {
  try {
    await startSummaryApi();
  } catch {
    console.error(JSON.stringify({ code: "SUMMARY_GENERATOR_START_FAILED", source: SUMMARY_GENERATOR_EVENT_SOURCE }));
    process.exitCode = 1;
  }
}
