import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import {
  createSampleHandler, START_ITEM_WINDOW_PATH, STOP_ITEM_WINDOW_PATH, STOP_TASK_PROFILE_PATH,
} from "../src/api/server";
import { StartItemWindowResponseSchema, StopItemWindowResponseSchema } from "../src/api/task-command-schema";
import { loadConfig } from "../src/config";
import { ItemWindowCollector } from "../src/task-profile/item-window-collector";
import { CollectorInputSchema, OwnedProcessSchema } from "../src/task-profile/profile-schema";
import { readProcessIdentity } from "../src/task-profile/process-stat";

const tempRoots: string[] = [];
const identity = { pipeline_name: "digest", run_id: "fixture-day", task_name: "work-item" };
const target = { pid: 342, start_ticks: "12" };
const workerStat = (start: string) => `${target.pid} (recorded) S 1 1 1 0 -1 0 0 0 7 0 100 200 0 0 20 0 1 0 ${start}\n`;
const meminfo = (swapFree: number) =>
  `MemTotal: 16000 kB\nMemAvailable: 6000 kB\nSwapFree: ${swapFree} kB\nSwapTotal: 1024 kB\n`;

async function procRoot() {
  const root = await mkdtemp(join(tmpdir(), "idhazh-item-window-"));
  tempRoots.push(root);
  await mkdir(join(root, String(target.pid)));
  await Bun.write(join(root, String(target.pid), "stat"), workerStat(target.start_ticks));
  return root;
}

function post(path: string, body: unknown) {
  return new Request(`http://localhost${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

async function memoryConfig() {
  const config = await loadConfig();
  config.task_profile = { ...config.task_profile, enabled: true, memory_enabled: true, machine_memory_enabled: true };
  return config;
}

afterEach(async () => {
  for (const root of tempRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

test("the item window keeps only the swap the machine had at close, and closes once", async () => {
  const root = await procRoot();
  const config = await memoryConfig();
  await Bun.write(join(root, "meminfo"), meminfo(1024));
  const watch = new ItemWindowCollector(CollectorInputSchema.parse({
    operation: createRootContext(), identity, context: { platform: "linux", procRoot: root }, target, server: null,
    config: config.task_profile, max_proc_bytes: config.max_proc_bytes, worker_pid: target.pid,
    clock_ticks_per_second: { value: null, reason: "configured_off" }, expires_after_ms: null, item_poll_ms: 1000,
  }));
  watch.poll();
  await Bun.write(join(root, "meminfo"), meminfo(512));
  const closed = watch.close("success", "explicit_stop");
  expect(closed.cells).toEqual({ os_swap_free_bytes: 512 * 1024, os_swap_total_bytes: 1024 * 1024 });
  await Bun.write(join(root, "meminfo"), meminfo(0));
  expect(watch.close("error", "explicit_stop")).toBe(closed);
});

test("zero polls read nothing between the endpoints, and mode handles cannot cross", async () => {
  const root = await procRoot();
  const config = await memoryConfig();
  const context = { platform: "linux", procRoot: root };
  await Bun.write(join(root, "meminfo"), meminfo(512));
  const input = { identity, target, waiting_heartbeat_seconds: 0, memory_profiling_enabled: false };
  const handler = createSampleHandler(config, context, () => { throw new Error("Item cells are not generic reports"); },
    { writeEvent: () => {} });
  try {
    expect((await handler(post(START_ITEM_WINDOW_PATH, { ...input, memory_profiling_enabled: true }))).status).toBe(400);
    expect((await handler(post(START_ITEM_WINDOW_PATH, { ...input, target: { ...target, start_ticks: "11" } }))).status).toBe(409);
    const body = StartItemWindowResponseSchema.parse(await (await handler(post(START_ITEM_WINDOW_PATH, input))).json());
    if (body.status !== "started") throw new Error("Expected an active item handle");
    const close = { handle: body.handle, outcome: "success" };
    expect((await handler(post(STOP_TASK_PROFILE_PATH, close))).status).toBe(404);
    // A mistakenly scheduled zero-delay poll would find the worker gone and remember it.
    await rm(join(root, String(target.pid), "stat"));
    await Bun.sleep(25);
    await Bun.write(join(root, String(target.pid), "stat"), workerStat(target.start_ticks));
    const result = StopItemWindowResponseSchema.parse(await (await handler(post(STOP_ITEM_WINDOW_PATH, close))).json());
    if (result.status !== "stopped") throw new Error("Expected item cells");
    expect(result.end_reason).toBe("explicit_stop");
    expect(result.profile.cells).toEqual({ os_swap_free_bytes: null, os_swap_total_bytes: null });
    expect(await (await handler(post(STOP_ITEM_WINDOW_PATH, { ...close, outcome: "error" }))).json()).toEqual(result);
  } finally { await handler.close(); }
  const disabled = createSampleHandler(await loadConfig(), context, undefined, { writeEvent: () => {} });
  try {
    expect(await (await disabled(post(START_ITEM_WINDOW_PATH, input))).json())
      .toEqual({ status: "disabled", reason: "configured_off" });
  } finally { await disabled.close(); }
});

test("a missing memory reading stays empty and a recycled worker cancels the window", async () => {
  const root = await procRoot();
  const handler = createSampleHandler(await memoryConfig(), { platform: "linux", procRoot: root }, undefined,
    { writeEvent: () => {} });
  try {
    const body = StartItemWindowResponseSchema.parse(await (await handler(post(START_ITEM_WINDOW_PATH,
      { identity, target, waiting_heartbeat_seconds: 0 }))).json());
    if (body.status !== "started") throw new Error("Expected an active item handle");
    await Bun.write(join(root, String(target.pid), "stat"), workerStat("99"));
    const result = StopItemWindowResponseSchema.parse(await (await handler(post(STOP_ITEM_WINDOW_PATH,
      { handle: body.handle, outcome: "error" }))).json());
    if (result.status !== "stopped") throw new Error("Expected item cells");
    expect(result.end_reason).toBe("pid_reused");
    expect(result.profile.outcome).toBe("cancelled");
    expect(result.profile.cells).toEqual({ os_swap_free_bytes: null, os_swap_total_bytes: null });
  } finally { await handler.close(); }
});

test.skipIf(process.platform !== "linux")("live Linux pins a real process and observes its exit before close", async () => {
  const config = await memoryConfig();
  const worker = Bun.spawn([process.execPath, "-e", "await Bun.stdin.text(); process.exit(7)"],
    { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
  const handler = createSampleHandler(config, {}, undefined, { writeEvent: () => {} });
  try {
    const observed = readProcessIdentity(worker.pid, config.max_proc_bytes, {});
    if (observed.value === null) throw new Error(observed.reason);
    const pin = OwnedProcessSchema.parse({ pid: worker.pid, start_ticks: observed.value.start_ticks });
    const input = { identity, target: pin, waiting_heartbeat_seconds: 0 };
    expect((await handler(post(START_ITEM_WINDOW_PATH, {
      ...input, target: { pid: worker.pid, start_ticks: String(BigInt(pin.start_ticks) + 1n) },
    }))).status).toBe(409);
    const start = async () => {
      const res = await handler(post(START_ITEM_WINDOW_PATH, input));
      expect(res.status).toBe(200);
      const result = StartItemWindowResponseSchema.parse(await res.json());
      if (result.status !== "started") throw new Error("Expected a live pinned process");
      return result.handle;
    };
    const stop = async (handle: string) => {
      const res = await handler(post(STOP_ITEM_WINDOW_PATH, { handle, outcome: "success" }));
      const result = StopItemWindowResponseSchema.parse(await res.json());
      if (result.status !== "stopped") throw new Error("Expected a closed process");
      return result;
    };
    const reading = await stop(await start());
    expect(reading.end_reason).toBe("explicit_stop");
    expect(reading.profile.cells.os_swap_total_bytes).toBeGreaterThanOrEqual(0);
    const interrupted = await start();
    worker.stdin.end();
    expect(await worker.exited).toBe(7);
    expect(await stop(interrupted)).toMatchObject({ end_reason: "owner_exited", profile: { outcome: "cancelled" } });
  } finally {
    if (worker.exitCode === null) worker.kill();
    await Promise.all([worker.exited, handler.close()]);
  }
});
