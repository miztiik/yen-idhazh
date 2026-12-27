/** Serve one graph store listener until its owner closes stdin or signals it to stop. */
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { z } from "zod";
import { createGraphApp } from "./create-graph-app";
import { createGraphEvent } from "./create-graph-event";
import { GraphReadySchema } from "./declare-graph-contracts";
import { loadGraphConfig } from "./load-graph-config";

async function serveGraphApi() {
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
    const config = await loadGraphConfig(root);
    const port = values.port === undefined ? config.listener.port
      : z.coerce.number().int().positive().max(65535).parse(values.port);
    // Idle timeout 0: a checkpoint answers once the file is written.
    const server = await serveApiApp(
      { hostname: config.listener.hostname, port, idle_timeout_seconds: 0 },
      createApiApp({ name: "store-graph", create: () => createGraphApp({ config, root }) }),
    );
    process.stdout.write(`${JSON.stringify(GraphReadySchema.parse({ event: "graph_api_ready", pid: process.pid, port: server.port }))}\n`);
    await new Promise<void>(resolve => {
      if (lifetime.signal.aborted) resolve();
      else lifetime.signal.addEventListener("abort", () => resolve(), { once: true });
    });
    await server.stop();
  } catch (error) {
    writeEventLine(createGraphEvent("store_graph_failed", operation, {
      code: "GRAPH_STARTUP_FAILED", status: 500,
      // Which settings were refused, never their values.
      detail: error instanceof z.ZodError ? `refused: ${error.issues.map(issue => issue.path.join(".")).join(", ")}`.slice(0, 200) : null,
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

if (import.meta.main) await serveGraphApi();
