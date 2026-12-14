/** Does the listener-only wrapper run a command against a live listener, keep a measured run's variables out of it, and refuse to run it without one? */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { API_HEALTH_PATH } from "@idhazh/serve-pipeline-apis/startup";
import { runListenerTask } from "../src/api/run-listener-task";
import { recordedMachineTask } from "./machine-api-recordings";

const probeScript = `
  import { writeFileSync } from "node:fs";
  const [, port, out, health] = Bun.argv;
  const reply = await fetch("http://127.0.0.1:" + port + health);
  const { identity } = await reply.json();
  writeFileSync(out, JSON.stringify({
    status: reply.status, group: identity.group,
    inherited: Object.keys(process.env).filter(name => name.startsWith("IDHAZH_MACHINE_API_") || name === "IDHAZH_MACHINE_PROCESS_PINS"),
  }));
  process.exitCode = 7;
`;

test("the command meets a live machine listener, inherits none of a measured run's variables and returns its own exit code", async () => {
  const fixture = await recordedMachineTask();
  try {
    const out = join(fixture.root, "seen.json");
    const code = await runListenerTask({
      root: fixture.root,
      env: {
        ...process.env,
        IDHAZH_MACHINE_API_ORIGIN: "http://127.0.0.1:1", IDHAZH_MACHINE_API_STATE_ROOT: "stale",
        IDHAZH_MACHINE_API_TIMEOUT_MS: "1", IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES: "1",
        IDHAZH_MACHINE_PROCESS_PINS: "{}",
      },
      command: [process.execPath, "-e", probeScript, String(fixture.startup.server.port), out, API_HEALTH_PATH],
    });
    expect(code).toBe(7);
    expect(await Bun.file(out).json()).toEqual({ status: 200, group: "machine", inherited: [] });
  } finally { await fixture.close(); }
}, 60000);

test("a listener that will not start means the command is not run", async () => {
  const fixture = await recordedMachineTask();
  const { hostname, port } = fixture.startup.server;
  const occupant = Bun.serve({ hostname, port, fetch: () => new Response() });
  try {
    const marker = join(fixture.root, "ran.txt");
    const code = await runListenerTask({
      root: fixture.root, env: process.env,
      command: [process.execPath, "-e", `require("node:fs").writeFileSync(Bun.argv[1], "ran")`, marker],
    });
    expect(code).toBe(1);
    expect(await Bun.file(marker).exists()).toBe(false);
  } finally {
    await occupant.stop(true);
    await fixture.close();
  }
}, 60000);
