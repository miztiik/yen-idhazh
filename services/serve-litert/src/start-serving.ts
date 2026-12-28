/** How is one model prepared, proven and served until the caller stops it? */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createServingApp } from "./create-serving-app";
import { ReadinessSchema } from "./declare-serving-contracts";
import { loadModelPreset, loadServingSettings } from "./load-serving-settings";
import { startEngine } from "./own-engine";
import { prepareModel } from "./prepare-model";
import { prepareRuntime } from "./prepare-runtime";

export async function startLitertServer(input: { root: string; preset: string; home: string; signal: AbortSignal }) {
  const { root, home, signal } = input;
  const settings = await loadServingSettings(root);
  const model = await loadModelPreset(root, input.preset);
  const startup = AbortSignal.any([signal, AbortSignal.timeout(settings.startup_timeout_seconds * 1000)]);
  const runtime = await prepareRuntime({ runtime: settings.runtime, home, token: process.env.GITHUB_TOKEN, signal: startup });
  const { path: weights, ...identity } = await prepareModel({ model, home, signal: startup });
  const started = performance.now();
  const engine = await startEngine({
    model, library: runtime.library, weights, maxReplyBytes: settings.max_reply_bytes, signal: startup,
  });
  try {
    // One token proves the model answers before the server says it is ready.
    await engine.complete({ model: model.id, max_tokens: 1, messages: [{ role: "user", content: "ready" }] }, startup);
    const readiness = ReadinessSchema.parse({
      model_id: model.id, runtime: model.runtime, runtime_version: runtime.version, ...identity,
      context_tokens: model.context_tokens, cpu_threads: model.cpu_threads, load_ms: performance.now() - started,
    });
    const host = `${settings.hostname}:${settings.port}`;
    const app = createServingApp({
      host, readiness, complete: engine.complete,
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
  const server = await startLitertServer({
    root, preset: values.preset, home: resolve(values.home ?? join(root, "backend", "var", "serve-litert")),
    signal: stopping.signal,
  });
  process.stdout.write(`${JSON.stringify({ origin: server.origin, readiness: server.readiness })}\n`);
  stopping.signal.addEventListener("abort", () => void server.stop(), { once: true });
}
