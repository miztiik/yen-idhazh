/** How is one model prepared, proven and served until the caller stops it? */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { completeWithEngine } from "./call-engine";
import { createServingApp } from "./create-serving-app";
import { ReadinessSchema } from "./declare-serving-contracts";
import type { CompletionRequest } from "./declare-serving-contracts";
import { loadModelPreset, loadServingSettings } from "./load-serving-settings";
import { readRuntimeVersion, startEngine } from "./own-engine";
import { prepareModel } from "./prepare-model";

export async function startSmallModelServer(input: { root: string; preset: string; home: string; signal: AbortSignal }) {
  const { root, home, signal } = input;
  const settings = await loadServingSettings(root);
  const model = await loadModelPreset(root, input.preset);
  const startupMs = settings.startup_timeout_seconds * 1000;
  const runtime_version = await readRuntimeVersion(home);
  const weights = await prepareModel({ model, home, signal: AbortSignal.any([signal, AbortSignal.timeout(startupMs)]) });
  const engine = await startEngine({ model, home, port: settings.engine_port, startupMs, signal });
  try {
    const complete = (request: CompletionRequest, requestSignal: AbortSignal) => completeWithEngine({
      origin: engine.origin, model, request, maxReplyBytes: settings.max_reply_bytes, signal: requestSignal,
    });
    // The runtime loads weights on its first request, so one token proves the model and times the load.
    const started = performance.now();
    await complete(
      { model: model.id, max_tokens: 1, messages: [{ role: "user", content: "ready" }] },
      AbortSignal.any([signal, AbortSignal.timeout(startupMs)]),
    );
    const readiness = ReadinessSchema.parse({
      model_id: model.id, runtime: model.runtime, runtime_version, ...weights,
      context_tokens: model.context_tokens, cpu_threads: model.cpu_threads, load_ms: performance.now() - started,
    });
    const host = `${settings.hostname}:${settings.port}`;
    const app = createServingApp({
      host, readiness, complete,
      maxRequestBytes: settings.max_request_bytes,
      requestTimeoutMs: settings.request_timeout_seconds * 1000,
    });
    const server = Bun.serve({ hostname: settings.hostname, port: settings.port, idleTimeout: 0, fetch: app.fetch });
    return {
      origin: `http://${host}`,
      readiness,
      peakMemoryBytes: engine.peakMemoryBytes,
      async stop() {
        await server.stop(true);
        await engine.stop();
      },
    };
  } catch (error) {
    await engine.stop();
    throw error;
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    args: Bun.argv.slice(2), strict: true, allowPositionals: false,
    options: { preset: { type: "string" }, home: { type: "string" } },
  });
  if (!values.preset) throw new Error("Usage: --preset models/<file>.json [--home <runtime directory>]");
  const root = process.cwd();
  const stopping = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stopping.abort());
  const server = await startSmallModelServer({
    root, preset: values.preset, home: resolve(values.home ?? join(root, "backend", "var", "serve-small-model")),
    signal: stopping.signal,
  });
  process.stdout.write(`${JSON.stringify({ origin: server.origin, readiness: server.readiness })}\n`);
  stopping.signal.addEventListener("abort", () => void server.stop(), { once: true });
}
