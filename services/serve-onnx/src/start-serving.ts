/** How is one ONNX model loaded, proven and served until the caller stops it? */
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createServingApp } from "./create-serving-app";
import { ReadinessSchema } from "./declare-serving-contracts";
import { loadServerModel, loadServingSettings } from "./load-serving-settings";
import { startEngine } from "./own-engine";

export async function startOnnxServer(input: { root: string; model?: string; home: string; signal: AbortSignal }) {
  const { root, home, signal } = input;
  const settings = await loadServingSettings(root);
  const id = input.model ?? settings.default_model;
  const model = await loadServerModel(root, settings, id);
  const startup = AbortSignal.any([signal, AbortSignal.timeout(settings.startup_timeout_seconds * 1000)]);
  const started = performance.now();
  const engine = await startEngine({
    id, model, cacheDir: join(home, "cache"), int8Math: settings.int8_math, maxReplyBytes: settings.max_reply_bytes,
    signal: startup,
  });
  try {
    // One token proves the model answers before the server says it is ready.
    await engine.complete({
      model: id, max_tokens: 1, messages: [{ role: "user", content: "ready" }],
      chat_template_kwargs: { enable_thinking: false },
    }, startup);
    const { revision, files, runtime_versions } = engine.identity();
    const readiness = ReadinessSchema.parse({
      model_id: id, runtime: "transformers-js", runtime_versions, repo: model.repo, revision, files,
      context_tokens: model.context_tokens, cpu_threads: model.cpu_threads, load_ms: performance.now() - started,
    });
    const { hostname, port } = settings.listener;
    const lease = randomBytes(32).toString("hex");
    const app = createServingApp({
      host: `${hostname}:${port}`, lease, readiness, reasons: model.reasoning !== undefined, engine,
      maxRequestBytes: settings.max_request_bytes,
      requestTimeoutMs: settings.request_timeout_seconds * 1000,
    });
    // Idle timeout 0: a reply can take minutes before its first byte.
    const server = await serveApiApp({ hostname, port, idle_timeout_seconds: 0 }, createApiApp({
      name: "serve-onnx",
      create: () => ({
        // Above the app's own limit, so an oversized body gets the app's named refusal.
        maxRequestBodyBytes: settings.max_request_bytes * 2,
        idleTimeoutMode: "bounded",
        fetch: (request: Request) => app.fetch(request),
        close: async () => {},
      }),
    }));
    return {
      origin: `http://${hostname}:${port}`,
      lease,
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
  const { values, positionals } = parseArgs({
    args: Bun.argv.slice(2), strict: true, allowPositionals: true,
    options: { model: { type: "string" }, home: { type: "string" } },
  });
  if (positionals.length === 0) throw new Error("Usage: [--model <id>] [--home <directory>] -- <command> [args]");
  const root = process.cwd();
  const stopping = new AbortController();
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => stopping.abort());
  const server = await startOnnxServer({
    root, model: values.model, home: resolve(values.home ?? join(root, "backend", "var", "serve-onnx")),
    signal: stopping.signal,
  });
  try {
    // Only the command receives the private token, through its environment.
    const command = Bun.spawn(positionals, {
      env: { ...process.env, IDHAZH_ONNX_SERVING_ORIGIN: server.origin, IDHAZH_ONNX_SERVING_LEASE: server.lease },
      stdin: "inherit", stdout: "inherit", stderr: "inherit", signal: stopping.signal,
    });
    process.exitCode = await command.exited;
  } finally {
    await server.stop();
  }
}
