/** Verify the production launcher and profile endpoints against the hosted Linux kernel. */
import { strict as assert } from "node:assert";
import { closeSync, openSync, writeSync } from "node:fs";
import { createSampleHandler, START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH } from "../src/api/server";
import { StartTaskProfileResponseSchema, StopTaskProfileResponseSchema } from "../src/api/task-command-schema";
import { configureJobProfiles, loadConfig } from "../src/config";
import { readLinuxFile } from "../src/probe/proc-reader";
import { cgroupView, groupMembership, locateTaskCgroup } from "../src/task-cgroup/locate-task-cgroup";
import { prepareTaskCgroup, retireTaskCgroup, taskCgroupCommand } from "../src/task-cgroup/own-task-cgroup";
import { kernelCount, readCpuStat } from "../src/task-cgroup/read-cgroup-counters";
import { readCgroupToken, TASK_CGROUP_ENV } from "../src/task-cgroup/task-cgroup-source";
import type { TaskCgroupSource } from "../src/task-cgroup/task-cgroup-source";
import { captureProcessPin } from "../src/task-profile/process-stat";

const config = await loadConfig();
const limit = config.max_proc_bytes;
const depth = config.task_cgroup.max_ancestors;
const cpuWork = `
  const start = process.cpuUsage();
  while (true) {
    const reading = process.cpuUsage(start);
    if (reading.user + reading.system >= 100000) {
      console.log(reading.user + reading.system);
      break;
    }
  }
`;
const run = (source: TaskCgroupSource, code: string) => Bun.spawnSync(
  taskCgroupCommand(source, [process.execPath, "-e", code]),
  { env: { ...process.env, [TASK_CGROUP_ENV]: source }, stdout: "pipe", stderr: "pipe" },
);
const denied = run(`direct:idhazh-task-${"0".repeat(32)}:0:0`, "console.log('ran once'); process.exit(7)");
assert.equal(denied.exitCode, 7);
assert.equal(denied.stdout.toString().trim(), "ran once");
assert.match(denied.stderr.toString(), /workload admission could not be verified/);

const original = cgroupView(limit, depth);
const originalControls = original === null ? null
  : readLinuxFile(`${original.directory}/cgroup.subtree_control`, limit).value;

async function verifyGroup(source: TaskCgroupSource) {
  const scope = locateTaskCgroup(source, limit, depth);
  assert.ok(scope, "created group must still be a child of the original parent");
  const { group } = scope;
  assert.ok(original);
  const membership = original.membership;
  const charge = (file: "memory.current" | "memory.peak") => kernelCount(readLinuxFile(`${group}/${file}`, limit).value);
  const usage = () => {
    const cpu = readCpuStat(group, limit);
    assert.ok(cpu, "the admitted private group must expose CPU usage");
    return cpu.usage;
  };
  const preheat = run(source, "console.log(new Uint8Array(160 * 1024 ** 2).fill(1).at(-1))");
  assert.equal(preheat.exitCode, 0);
  assert.equal(preheat.stderr.toString(), "");
  const lifetimePeak = charge("memory.peak");
  let canReset = false;
  if (lifetimePeak !== null) {
    let fd: number | undefined;
    try {
      fd = openSync(`${group}/memory.peak`, "r+");
      canReset = writeSync(fd, "0") === 1;
    } catch (error) {
      if (!(error instanceof Error && "code" in error
        && ["EACCES", "EINVAL", "EOPNOTSUPP", "EPERM", "EROFS"].includes(String(error.code)))) throw error;
    } finally { if (fd !== undefined) closeSync(fd); }
  }
  const held = Bun.spawn(taskCgroupCommand(source, [process.execPath, "-e", `
    const allocation = new Uint8Array(24 * 1024 ** 2).fill(1);
    console.log("ready");
    for await (const _ of Bun.stdin.stream()) console.log(allocation.at(-1));
  `]), { env: { ...process.env, [TASK_CGROUP_ENV]: source }, stdin: "pipe", stdout: "pipe", stderr: "inherit" });
  const handler = createSampleHandler(configureJobProfiles(config, true), {}, () => {},
    { writeEvent() {} }, { source, work: "digest-work" });
  const post = (path: string, value: object) => handler(new Request(`http://localhost${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value),
  }));
  try {
    const ready = held.stdout.getReader();
    assert.match(new TextDecoder().decode((await ready.read()).value), /ready/);
    ready.releaseLock();
    const target = captureProcessPin(held.pid, limit);
    assert.ok(target, "resident worker has a live start pin");
    assert.equal(groupMembership(held.pid, limit, depth), `${membership === "/" ? "" : membership}/${scope.name}`);
    const identity = { pipeline_name: "digest", task_name: "work", run_id: "hosted-check" };
    const open = await post(START_TASK_PROFILE_PATH, {
      identity, target, inventory: { processes: [{ role: "digest-worker", slot: 0, pin: target }] },
      measure_task_cgroup: true,
    });
    assert.equal(open.status, 200);
    const opened = StartTaskProfileResponseSchema.parse(await open.json());
    assert.equal(opened.status, "started");
    if (opened.status !== "started") throw new Error("The scoped profile was disabled");

    const beforeOutside = usage();
    const outside = run("not_prepared", cpuWork);
    assert.equal(outside.exitCode, 0);
    assert.ok(usage() - beforeOutside < Number(outside.stdout.toString().trim()) / 2,
      "outside work must not increase the group's CPU usage by its own cost");
    const inside = run(source, `
      const child = Bun.spawnSync([process.execPath, "-e", ${JSON.stringify(cpuWork)}]);
      if (child.exitCode !== 0) process.exit(1);
      process.stdout.write(child.stdout);
      console.log(new Uint8Array(48 * 1024 ** 2).fill(1).at(-1));
    `);
    assert.equal(inside.exitCode, 0);
    const exitedCpu = Number(inside.stdout.toString().split("\n")[0]);
    assert.ok(exitedCpu >= 100000);
    const stop = await post(STOP_TASK_PROFILE_PATH, { handle: opened.handle, outcome: "success" });
    assert.equal(stop.status, 200);
    const closed = StopTaskProfileResponseSchema.parse(await stop.json());
    assert.equal(closed.status, "stopped");
    if (closed.status !== "stopped") throw new Error("The scoped profile did not return");
    const result = closed.profile.task_cgroup;
    assert.ok(result?.reason === null, `private reads unavailable: ${result?.reason ?? "not reported"}`);
    assert.ok(result.usage_usec !== null && result.usage_usec >= exitedCpu,
      "CPU usage must include the child that already exited");
    if (charge("memory.current") === null) {
      assert.equal(result.memory_reason, "controller_unavailable");
      assert.equal(result.memory_peak_bytes, null);
    } else {
      assert.ok(result.memory_baseline_bytes !== null && result.memory_baseline_bytes >= 24 * 1024 ** 2);
      assert.ok(result.memory_current_bytes !== null);
      assert.ok(result.memory_peak_bytes !== null);
      if (lifetimePeak !== null) assert.ok(result.memory_peak_bytes < lifetimePeak, "the pre-window peak must not leak");
      assert.equal(result.peak_method, canReset ? "exact" : "sampled_lower_bound");
      if (canReset) {
        assert.ok(result.memory_peak_bytes >= 48 * 1024 ** 2, "the exact peak must include a short-lived allocation");
      }
    }
    assert.equal(groupMembership("self", limit, depth), membership);
    assert.equal(readLinuxFile(`${scope.directory}/cgroup.subtree_control`, limit).value, originalControls);
    console.log(`Hosted private task cgroup verified: exited descendant included, outside work excluded; `
      + `throttling=${result.nr_throttled === null ? "unavailable" : "observed"}, peak=${result.peak_method ?? "unavailable"}`);
  } finally {
    try { await handler.close(); }
    finally {
      held.stdin.end();
      await held.exited;
    }
  }
}

const source = prepareTaskCgroup(config, process.env, true);
if (readCgroupToken(source) === null) {
  const result = run(source, "console.log('ran once'); process.exit(7)");
  assert.equal(result.exitCode, 7);
  assert.equal(result.stdout.toString().trim(), "ran once");
  console.log(`Hosted task cgroup unavailable: ${source}; workload preserved`);
} else {
  try { await verifyGroup(source); }
  finally { retireTaskCgroup(config, process.env, source); }
}
