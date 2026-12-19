/** Start the real local encoder for a caller's offline integration test. */
import { createRootContext } from "@idhazh/common-contracts";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createSearchApp } from "../src/create-search-app";
import { createSearchBinding } from "../src/create-search-binding";
import { SEARCH_GROUP } from "../src/declare-search-contracts";
import { loadSearchConfig } from "../src/load-search-config";
import { loadSearchModel } from "../src/load-search-model";

export async function startSearchTestServer(root: string) {
  const config = await loadSearchConfig({ root });
  const model = await loadSearchModel(config);
  const lease = "ab".repeat(config.settings.lease_bytes);
  const binding = createSearchBinding({ lease, settings: config.settings, capacity: model.capacity, encoder: model.identity });
  const clientRoot = await mkdtemp(join(process.cwd(), ".search-client-test-"));
  let app: ReturnType<typeof createSearchApp> | undefined;
  let server: ReturnType<typeof Bun.serve> | undefined;
  try {
    server = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      fetch(request) {
        if (app === undefined) throw new Error("Search test server is not ready");
        return app.fetch(request);
      },
    });
    app = createSearchApp({
      settings: config.settings, model, lease, host: `127.0.0.1:${server.port}`, context: createRootContext(),
    });
    await mkdir(join(clientRoot, "config", "text-encoder"), { recursive: true });
    await copyFile(join(root, "config", "idhazh.json"), join(clientRoot, "config", "idhazh.json"));
    await copyFile(join(root, "config", "text-encoder", "search-settings.json"),
      join(clientRoot, "config", "text-encoder", "search-settings.json"));
    const listeners = JSON.parse(await readFile(join(root, "config", "hono-server.json"), "utf8"));
    listeners.listeners[SEARCH_GROUP].port = server.port;
    await writeFile(join(clientRoot, "config", "hono-server.json"), JSON.stringify(listeners));
  } catch (error) {
    await server?.stop(true);
    await app?.close();
    await rm(clientRoot, { recursive: true, force: true });
    throw error;
  }
  const readyApp = app;
  return {
    binding, leaseBytes: config.settings.lease_bytes, server, clientRoot,
    close: async () => {
      await readyApp.close();
      await rm(clientRoot, { recursive: true, force: true });
    },
  };
}
