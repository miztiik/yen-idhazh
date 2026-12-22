/** Start the real local encoder for a caller's offline integration test. */
import { createRootContext, readTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createSearchApp } from "../src/create-search-app";
import { createSearchBinding } from "../src/create-search-binding";
import { SEARCH_GROUP, SearchSettingsSchema } from "../src/declare-search-contracts";
import { loadSearchConfig } from "../src/load-search-config";
import { loadSearchModel } from "../src/load-search-model";

export async function startSearchTestServer(
  root: string,
  maxTexts?: number,
  routeReply?: (response: Response) => Response,
) {
  const config = await loadSearchConfig({ root });
  const settings = SearchSettingsSchema.parse({ ...config.settings, max_texts: maxTexts ?? config.settings.max_texts });
  const model = await loadSearchModel(config);
  const lease = "ab".repeat(settings.lease_bytes);
  const binding = createSearchBinding({ lease, settings, capacity: model.capacity, encoder: model.identity });
  const requestContexts: OperationMetadata[] = [];
  const clientRoot = await mkdtemp(join(process.cwd(), ".search-client-test-"));
  let app: ReturnType<typeof createSearchApp> | undefined;
  let server: ReturnType<typeof Bun.serve> | undefined;
  try {
    server = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      fetch(request) {
        if (app === undefined) throw new Error("Search test server is not ready");
        const context = readTraceContext({
          traceparent: request.headers.get("traceparent") ?? undefined,
          tracestate: request.headers.get("tracestate") ?? undefined,
        });
        if (context !== undefined) requestContexts.push(context);
        const response = app.fetch(request);
        return routeReply === undefined ? response : Promise.resolve(response).then(routeReply);
      },
    });
    app = createSearchApp({
      settings, model, lease, host: `127.0.0.1:${server.port}`, context: createRootContext(),
    });
    await mkdir(join(clientRoot, "config", "text-encoder"), { recursive: true });
    await copyFile(join(root, "config", "idhazh.json"), join(clientRoot, "config", "idhazh.json"));
    await writeFile(join(clientRoot, "config", "text-encoder", "search-settings.json"), JSON.stringify(settings));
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
    binding, leaseBytes: settings.lease_bytes, server, clientRoot, requestContexts,
    close: async () => {
      await readyApp.close();
      await rm(clientRoot, { recursive: true, force: true });
    },
  };
}
