/** Drive the real native profile route with two named recorded proc observations. */
import { rename } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createMachineApp, loadMachineApiInputs } from "../src/api/create-machine-app";
import { START_ITEM_WINDOW_PATH, START_TASK_PROFILE_PATH } from "../src/api/server";

const root = Bun.argv[2];
if (root === undefined) throw new Error("Provide the recorded proc root");
const live = Bun.argv[3] === "--live-proc";
const settled = live ? {} : z.record(z.string().regex(/^(stat|meminfo|loadavg|\d+\/(?:stat|status))$/), z.string())
  .parse(await Bun.file(join(root, "settled.json")).json());
const inputs = await loadMachineApiInputs(fileURLToPath(new URL("../../../", import.meta.url)), join(root, "state"));
const config = inputs.probes.config;
config.task_profile = { ...config.task_profile, enabled: true, memory_enabled: true, machine_memory_enabled: true };
const app = createMachineApp({
  ...inputs, probes: {
    config, context: live ? {} : { platform: "linux", procRoot: root }, diagnostics: { writeEvent: () => {} },
  },
});
const server = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  async fetch(request) {
    const result = await app.fetch(request);
    const path = new URL(request.url).pathname;
    if (result.ok && (path === START_ITEM_WINDOW_PATH || path === START_TASK_PROFILE_PATH)) {
      await Promise.all(Object.entries(settled).map(([name, text]) => Bun.write(join(root, name), text)));
    }
    return result;
  },
});
await Bun.write(join(root, "origin.tmp"), server.url.origin);
await rename(join(root, "origin.tmp"), join(root, "origin"));
await Bun.stdin.text();
await app.close();
await server.stop(true);
