/** Serve one vector store listener until its owner closes stdin or signals it to stop. */
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { z } from "zod";
import { createVectorApp } from "./create-vector-app";
import { createVectorEvent } from "./create-vector-event";
import { VectorReadySchema } from "./declare-vector-contracts";
import { loadVectorConfig } from "./load-vector-config";

async function serveVectorApi() {
  const operation = createRootContext();
  const started = performance.now();
  const lifetime = new AbortController();
  const leave = () => lifetime.abort();
  process.stdin.once("end", leave);
  process.stdin.once("error", leave);
  process.stdin.resume();
  process.on("SIGINT", leave);
  process.on("SIGTERM", leave);
  try {
    const { values } = parseArgs({ args: Bun.argv.slice(2), strict: true, options: { port: { type: "string" } } });
    const root = process.cwd();
    const config = await loadVectorConfig(root);
    const port = values.port === undefined ? config.listener.port
      : z.coerce.number().int().positive().max(65535).parse(values.port);
    // Idle timeout 0: an open or a checkpoint answers once every table is read or written.
    const server = await serveApiApp(
      { hostname: config.listener.hostname, port, idle_timeout_seconds: 0 },
      createApiApp({ name: "store-vectors", create: () => createVectorApp({ config, root }) }),
    );
    process.stdout.write(`${JSON.stringify(VectorReadySchema.parse({ event: "vector_api_ready", pid: process.pid, port: server.port }))}\n`);
    await new Promise<void>(resolve => {
      if (lifetime.signal.aborted) resolve();
      else lifetime.signal.addEventListener("abort", () => resolve(), { once: true });
    });
    await server.stop();
  } catch (error) {
    writeEventLine(createVectorEvent("store_vectors_failed", operation, {
      code: "VECTOR_STARTUP_FAILED", status: 500,
      // Which settings were refused, never their values.
      detail: error instanceof z.ZodError ? `refused: ${error.issues.map(issue => issue.path.join(".")).join(", ")}`.slice(0, 300) : null,
      cause: [error instanceof Error ? error.name.slice(0, 80) : "Unknown"], duration_ms: performance.now() - started,
    }));
    process.exitCode = 1;
  } finally {
    process.stdin.off("end", leave);
    process.stdin.off("error", leave);
    process.stdin.pause();
    process.off("SIGINT", leave);
    process.off("SIGTERM", leave);
  }
}

if (import.meta.main) await serveVectorApi();
