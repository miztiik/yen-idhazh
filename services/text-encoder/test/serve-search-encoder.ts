/** A real search encoder on an ephemeral loopback port for the Python suite: it prints one JSON line, the
 * origin and the binding a caller would receive (the lease is `binding.lease`), then serves until stdin closes. */
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRootContext } from "@idhazh/common-contracts";
import { serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { createSearchApp } from "../src/create-search-app";
import { createSearchBinding } from "../src/create-search-binding";
import { SEARCH_GROUP } from "../src/declare-search-contracts";
import { loadSearchConfig } from "../src/load-search-config";
import { loadSearchModel } from "../src/load-search-model";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const config = await loadSearchConfig({ root });
const model = await loadSearchModel(config);
const lease = randomBytes(config.settings.lease_bytes).toString("hex");
const committed = await loadHonoSettings(root, SEARCH_GROUP);
let origin = "";
const app = createSearchApp({
  settings: config.settings, model, lease, host: () => new URL(origin).host, context: createRootContext(),
});
// Port 0 asks the system for a free port, so no sibling process or committed listener is disturbed.
const server = await serveApiApp({ ...committed, port: 0 }, app);
if (server.port === undefined) throw new Error("The test listener was not given a port");
origin = apiOrigin({ hostname: committed.hostname, port: server.port });
console.log(JSON.stringify({
  origin,
  binding: createSearchBinding({ lease, settings: config.settings, capacity: model.capacity, encoder: model.identity }),
}));

await new Promise<void>(resolve => {
  process.stdin.once("end", resolve);
  process.stdin.once("close", resolve);
  process.once("SIGINT", resolve);
  process.once("SIGTERM", resolve);
  process.stdin.resume();
});
await server.stop();
process.exit(0);
