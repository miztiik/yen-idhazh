/** Serves the source-text API on an ephemeral loopback port for the Python tests, and stops when its caller does. */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config";
import { createSourceTextApp } from "../src/source-text/create-source-text-app";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const { source_text: config } = await loadConfig(join(root, "config", "host-probes.json"));
const app = createSourceTextApp({ config });
const server = Bun.serve({
  hostname: "127.0.0.1", port: 0, maxRequestBodySize: app.maxRequestBodyBytes, fetch: request => app.fetch(request),
});

async function stop(): Promise<never> {
  await server.stop(true);
  await app.close();
  process.exit(0);
}
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
console.log(JSON.stringify({ origin: `http://127.0.0.1:${server.port}` }));
// A caller that exits without stopping this closes its end of stdin.
await Bun.stdin.stream().pipeTo(new WritableStream());
await stop();
