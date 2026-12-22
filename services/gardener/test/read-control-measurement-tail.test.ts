/** Does the owner wait for a measured plan as long as the machine listener's own committed waits allow, and read them from config? */
import { afterAll, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { readControlMeasurementTailMs } from "../src/read-control-measurement-tail";
import { writeCommittedFile } from "./build-gardener-config";
import { COMMITTED_CONFIG, makeCheckoutRoot, removeCheckoutRoots } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

test("is three readiness waits, the shutdown wait and two forced-exit allowances of the machine group's committed waits", async () => {
  const committed = JSON.parse(await readFile(join(COMMITTED_CONFIG, "hono-server.json"), "utf8"));
  const { readiness_timeout_ms, shutdown_timeout_ms, forced_exit_timeout_ms } = committed.supervision;
  const root = await makeCheckoutRoot();
  await writeCommittedFile(join(root, "config"), "hono-server.json", JSON.stringify(committed));

  expect(await readControlMeasurementTailMs(root)).toBe(3 * readiness_timeout_ms + shutdown_timeout_ms + 2 * forced_exit_timeout_ms);
});

test("follows the machine group's own waits when the committed map gives it some, and no other group's", async () => {
  const committed = JSON.parse(await readFile(join(COMMITTED_CONFIG, "hono-server.json"), "utf8"));
  committed.listeners.machine.supervision = { readiness_timeout_ms: 1000, shutdown_timeout_ms: 2000, forced_exit_timeout_ms: 300 };
  committed.listeners.gardener.supervision = { readiness_timeout_ms: 9000, shutdown_timeout_ms: 9000, forced_exit_timeout_ms: 9000 };
  const root = await makeCheckoutRoot();
  await writeCommittedFile(join(root, "config"), "hono-server.json", JSON.stringify(committed));

  expect(await readControlMeasurementTailMs(root)).toBe(3 * 1000 + 2000 + 2 * 300);
});

test("is not guessed when the listener map cannot be read: the read fails", async () => {
  await expect(readControlMeasurementTailMs(await makeCheckoutRoot())).rejects.toThrow();
});
