/** Which committed settings start the independent Bun summary listener? */
import { createSummaryListener } from "./api/create-summary-listener.js";
import { type SummaryHandlerOptions } from "./api/serve-http-api.js";
import { generatorRepositoryRoot, loadGeneratorConfig } from "./config/load-generator-config.js";
import { createBoundServingClient, loadModelRuntime, readServingBinding } from "./config/load-model-runtime.js";
import { SUMMARY_GENERATOR_EVENT_SOURCE } from "./declare-event-source.js";

export async function startSummaryApi(options: {
  env?: NodeJS.ProcessEnv;
  signal?: AbortSignal;
  writeEvent?: SummaryHandlerOptions["writeEvent"];
} = {}) {
  const env = options.env ?? process.env;
  const root = generatorRepositoryRoot;
  const runtime = await loadModelRuntime(readServingBinding(env), env.CONFIG_ROOT);
  options.signal?.throwIfAborted();
  return Bun.serve(createSummaryListener({
    ...loadGeneratorConfig(), runtime, writeEvent: options.writeEvent,
    connectModel: (context, signal) => createBoundServingClient({
      root, context, env,
      signal: options.signal === undefined ? signal : AbortSignal.any([signal, options.signal]),
    }).client,
  }));
}

if (import.meta.main) {
  try {
    await startSummaryApi();
  } catch {
    console.error(JSON.stringify({ code: "SUMMARY_GENERATOR_START_FAILED", source: SUMMARY_GENERATOR_EVENT_SOURCE }));
    process.exitCode = 1;
  }
}
