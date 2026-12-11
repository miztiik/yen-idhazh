/** Exercise Council's workflow caller with real commands and a loopback machine child. */
import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { COUNCIL_SELECTION_VERSION, CouncilSelectionSchema, CurrentTaskPerformanceRowSchema, TASK_PERFORMANCE_VERSION } from "@idhazh/common-contracts";
import { START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH } from "@idhazh/host-probes/api";
import { loadConfig } from "@idhazh/host-probes/config";
import { readProcessIdentity } from "@idhazh/host-probes/process-identity";
import { StartTaskProfileResponseSchema, StopTaskProfileResponseSchema } from "@idhazh/host-probes/profile-commands";
import { withMachineRecording } from "@idhazh/host-probes/recording-task";
import { verifyPrivateRawFile } from "@idhazh/ledger-file-writer";
import { GUARDRAILS_JUDGE_ID, PreparedJudgeStartupSchema } from "@idhazh/model-guardrails/prepared-contracts";
import { measureBytes } from "@idhazh/model-guardrails/prepared-files";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceResponseSchema, TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { admitCouncilArtifacts } from "../src/admit-council-artifacts";
import { councilMachineAdmission } from "../src/admit-council-machine";
import { boundsBundle } from "../src/locate-council-downloads";
import { loadMachineRegistry, readCouncilTask, readMachineFile, retainCouncilMachineFile } from "../src/retain-council-machine-evidence";
import { captureCouncilRunner, runCouncilMachineTask } from "../src/run-council-machine-task";
import { measureCouncilJudge, recordCouncilServing } from "../src/record-council-judge-task";
import { configureMachineOracle } from "./prepare-council-machine-oracle";

const rootDir = resolve(import.meta.dir, "../../..");
const entry = resolve(import.meta.dir, "../src/run-council-machine-task.ts");
const boundsEntry = resolve(import.meta.dir, "../src/read-council-job-inputs.ts");
const day = "2026-12-05", otherDay = "2026-12-04", openingDay = "2026-12-06";
const invocation = { run_id: `${openingDay}-1000`, attempt: 2, git_sha: "d".repeat(40) };
const envBase = {
  ...process.env, GITHUB_RUN_ID: "1000", GITHUB_RUN_ATTEMPT: "2", GITHUB_SHA: invocation.git_sha, COUNCIL_COMMIT: invocation.git_sha,
  COUNCIL_RUN_ID: invocation.run_id, IDHAZH_MACHINE_APIS_READY: "true", MEMORY_PROFILING: "off",
};
const worker = [
  process.execPath, "-e", `
    import { appendFileSync } from "node:fs";
    appendFileSync("work.jsonl", JSON.stringify({
      pid: process.pid, origin: process.env.IDHAZH_MACHINE_API_ORIGIN ?? null,
    }) + "\\n");
    console.log("work started");
    if (Bun.argv[1] === "hold") setInterval(() => {}, 60_000);
    else process.exitCode = 7;
  `,
];

async function withFixture(run: (root: string) => Promise<void>, fingerprintEnabled = true) {
  const root = await mkdtemp(join(tmpdir(), "council-machine-"));
  try {
    await mkdir(join(root, "config"));
    await mkdir(join(root, "backend", "var"), { recursive: true });
    await Promise.all(["hono-server.json", "host-fingerprints.json", "host-probes.json", "idhazh.json", "ledgers.json"]
      .map(name => copyFile(join(rootDir, "config", name), join(root, "config", name))));
    await configureMachineOracle(root, fingerprintEnabled);
    await run(root);
  } finally { await rm(root, { recursive: true, force: true }); }
}

async function verifyBoundsAdmission(scenario: "linked" | "invalid-bound" | "unlinked") {
  await withFixture(async root => {
    const env = { ...envBase, GITHUB_JOB: "job_bounds" };
    const signal = new AbortController().signal;
    const opening = await captureCouncilRunner({ root, env, signal });
    if (opening?.unit_id === undefined) throw new Error("Missing verified bounds fingerprint");
    const scope = { ...invocation, pipeline_name: "council", shard: 0 };
    const writer = { ...scope, task_name: "job_bounds", job: null, producer: TASK_PERFORMANCE_PRODUCER };
    const council = "backend/var/council";
    const bundle = `${council}/outgoing/job_bounds`;
    const ledger = "task-performance";
    const registry = await loadMachineRegistry(root);
    const invalid = scenario === "invalid-bound";
    if (scenario === "unlinked") {
      await withMachineRecording({
        root, env, signal, scope: { execution: { ...scope, runner_job: "job_bounds", accounting_days: [openingDay] }, memoryEnabled: false },
        request: async ({ origin, stateRoot }) => {
          const { job: _job, producer: _producer, ...requestWriter } = writer;
          const reply = await fetch(new URL(RECORD_TASK_PERFORMANCE_PATH, origin), {
            method: "POST", headers: { "content-type": "application/json" }, redirect: "error",
            body: JSON.stringify({
              date: openingDay, writer: requestWriter,
              measurement: { task_kind: "workflow-task", outcome: "success", elapsed_ms: 1, host_unit_id: null },
            }),
          });
          expect(reply.status).toBe(200);
          const written = RecordTaskPerformanceResponseSchema.parse(await reply.json());
          if (written.status !== "written") throw new Error("No task receipt was written");
          const file = await readMachineFile({
            root, registry, state: stateRoot, path: written.files[0].path, date: openingDay, writer, ledger,
            contract: { schema: CurrentTaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION },
          });
          await retainCouncilMachineFile({ root, store: bundle, date: openingDay, writer, file, ledger });
        },
      });
    } else {
      await writeFile(join(root, "config", "llm_council_job_timeouts.json"),
        `{"planning_timeout_minutes":21,"collection_timeout_minutes":${invalid ? "27.0" : "27"}}`);
      const caller = Bun.spawn([process.execPath, entry, "run", "--", process.execPath, boundsEntry, "bounds"],
        { cwd: root, env, stdout: "pipe", stderr: "pipe" });
      const [code, outputs, diagnostics] = await Promise.all([
        caller.exited, new Response(caller.stdout).text(), new Response(caller.stderr).text(),
      ]);
      if (code !== (invalid ? 1 : 0)) throw new Error(`Unexpected bounds exit ${code}: ${diagnostics}`);
      expect(outputs).toBe(invalid ? "" : "planning_timeout_minutes=21\ncollection_timeout_minutes=27\n");
    }

    const selection = CouncilSelectionSchema.parse({
      ...invocation, version: COUNCIL_SELECTION_VERSION, mode: "manual", anchor_date: day, window: [day],
      judges: [{ tenant: GUARDRAILS_JUDGE_ID, status: "active", dates: [day], shards: 1, model: null }],
    });
    const store = `${council}/incoming/${boundsBundle(selection)}`;
    await mkdir(join(root, council, "incoming"), { recursive: true });
    await rename(join(root, bundle), join(root, store));
    const machine = councilMachineAdmission(root, selection);
    const admission = await admitCouncilArtifacts({
      root, selection, matrix: "[]", signal, extraMarkers: machine.extraMarkers,
      workers: new Map([[GUARDRAILS_JUDGE_ID, "guardrails-api"]]), veto: async () => {},
    });
    if (scenario === "unlinked") {
      await expect(machine.beforeSettlement(admission)).rejects.toThrow("another task or opening fingerprint");
      return;
    }
    const admitted = await machine.beforeSettlement(admission);
    const timing = await readCouncilTask({
      root, registry, store, date: openingDay, writer, kind: "workflow-task", hostUnit: opening.unit_id,
    });
    if (timing === undefined) throw new Error("Missing verified bounds timing");
    expect(timing.row).toMatchObject({
      host_unit_id: opening.unit_id, outcome: invalid ? "error" : "success", subject_id: null, elapsed_ms: expect.any(Number),
    });
    expect(admitted.map(file => file.receipt.file_id)).toEqual([opening.file_id, timing.receipt.file_id]);
  });
}

test.skipIf(process.platform !== "linux").each(["linked", "invalid-bound"] as const)(
  "the collector admits the original bounds fingerprint and timing for %s", verifyBoundsAdmission,
);
test("the collector refuses a real bounds timing row without the admitted fingerprint link",
  () => verifyBoundsAdmission("unlinked"));

test("a serving observation links to the shard opening and carries no elapsed or model-load time", async () => {
  await withFixture(async root => {
    const cell = { ...invocation, date: day, shard: 0, shards: 1, judge_id: GUARDRAILS_JUDGE_ID };
    const alias = "fixture-model";
    const selection = CouncilSelectionSchema.parse({
      ...invocation, version: COUNCIL_SELECTION_VERSION, mode: "manual", anchor_date: day, window: [day],
      judges: [{ tenant: cell.judge_id, status: "active", dates: [day], shards: 1, model: {
        models_file: "models/model.json", preset_sha256: "0".repeat(64), model_id: alias, weights_sha256: "1".repeat(64),
      } }],
    });
    const env = {
      ...envBase, GITHUB_JOB: "judge", COUNCIL_SELECTION: JSON.stringify(selection),
      COUNCIL_TENANT: cell.judge_id, COUNCIL_DATE: day, COUNCIL_SHARD: "0",
    };
    const opening = await captureCouncilRunner({ root, env });
    if (opening?.unit_id === undefined) throw new Error("Missing the shard opening");
    const scope = { ...invocation, pipeline_name: "council", shard: cell.shard };
    await withMachineRecording({
      root, env, scope: { execution: { ...scope, runner_job: "judge", accounting_days: [day] }, memoryEnabled: false },
      request: async ({ origin, stateRoot, timeoutMs, maxResponseBytes, signal }) => recordCouncilServing({
        root, cell, trial: false, subject: alias, signal,
        env: {
          IDHAZH_MACHINE_API_ORIGIN: origin, IDHAZH_MACHINE_API_STATE_ROOT: stateRoot,
          IDHAZH_MACHINE_API_TIMEOUT_MS: String(timeoutMs), IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES: String(maxResponseBytes),
        },
        reading: {
          outcome: "success", elapsed_ms: null, model_load_ms: null,
          "llamacpp:prompt_tokens_total": 4, "llamacpp:prompt_seconds_total": 1, "llamacpp:n_tokens_max": 6,
        },
      }),
    });
    const task = await readCouncilTask({
      root, registry: await loadMachineRegistry(root), date: day,
      store: `backend/var/council/outgoing/shard-${cell.judge_id}-${day}-0`,
      writer: { ...scope, task_name: `serve-${cell.judge_id}`, job: null, producer: TASK_PERFORMANCE_PRODUCER },
      kind: "model-serving", subject: alias, hostUnit: opening.unit_id,
    });
    expect(task?.row).toMatchObject({
      host_unit_id: opening.unit_id, subject_id: alias, outcome: "success",
      elapsed_ms: null, model_load_ms: null, "llamacpp:prompt_tokens_total": 4, "llamacpp:prompt_seconds_total": 1, "llamacpp:n_tokens_max": 6,
    });
  });
});

test.each(["disabled", "unavailable"] as const)("a real command runs once and keeps its exit when telemetry is %s", async mode => {
  await withFixture(async root => {
    const env = {
      ...envBase, GITHUB_JOB: "job_bounds", IDHAZH_MACHINE_APIS_READY: String(mode !== "disabled"),
      IDHAZH_MACHINE_API_ORIGIN: "http://127.0.0.1:1",
      IDHAZH_MACHINE_API_STATE_ROOT: "backend/var/machine-task-foreign/state",
    };
    const server = await loadHonoSettings(root, "machine");
    let requests = 0;
    const occupied = mode === "unavailable" ? Bun.serve({
      hostname: server.hostname, port: server.port, fetch: () => { requests += 1; return new Response("not machine"); },
    }) : undefined;
    try {
      expect(await runCouncilMachineTask({ root, env, command: worker })).toBe(7);
      const work = (await readFile(join(root, "work.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
      expect(work).toEqual([{ pid: expect.any(Number), origin: null }]);
      expect(requests).toBe(0);
      expect(await Bun.file(join(root, `backend/var/council/outgoing/job_bounds/machine-receipts/${openingDay}/council-job_bounds-0-task-performance.json`)).exists())
        .toBe(false);
    } finally { await occupied?.stop(true); }
  });
});

test("draw captures one original opening before there is a selection", async () => {
  await withFixture(async root => {
    const env = { ...envBase, GITHUB_JOB: "draw", COUNCIL_SELECTION: undefined };
    const opening = await captureCouncilRunner({ root, env });
    if (opening === undefined) throw new Error("Draw must keep its verified opening");
    const store = join(root, "backend", "var", "council", "outgoing", "planner");
    const path = `state/raw/host-fingerprint/2026/12/06/${opening.file_id}.parquet`;
    const bytes = await readFile(join(store, path));
    const receiptPath = join(store, `machine-receipts/${openingDay}/council-draw-0-host-fingerprint.json`);
    expect(await Bun.file(receiptPath).json()).toEqual({
      version: "2026-10-09",
      identity: { ...invocation, job: "draw", pipeline_name: "council", task_name: "draw", shard: 0, producer: "telemetry.silicon" },
      writes: { [path]: measureBytes(bytes).sha256 },
    });
    const server = await loadHonoSettings(root, "machine");
    const occupied = Bun.serve({ hostname: server.hostname, port: server.port, fetch: () => new Response() });
    try { expect(await captureCouncilRunner({ root, env })).toEqual(opening); }
    finally { await occupied.stop(true); }
    expect(await readFile(join(store, path))).toEqual(bytes);
  });
});

test.each(["draw", "save_council_results"] as const)("the %s listener admits the selected dates, not the offered window", async phase => {
  await withFixture(async root => {
    const unselectedDay = "2026-12-03";
    const env = { ...envBase, GITHUB_JOB: phase, COUNCIL_SELECTION: JSON.stringify({
      ...invocation, version: "2026-11-30", mode: "scheduled", anchor_date: day, window: [day, unselectedDay, otherDay],
      judges: [{ tenant: GUARDRAILS_JUDGE_ID, status: "active", dates: [day, otherDay], shards: 1, model: null }],
    }) };
    expect(await captureCouncilRunner({ root, env })).toBeUndefined();
    expect(await runCouncilMachineTask({ root, env, command: [
      process.execPath, "-e", `
        import { appendFileSync } from "node:fs";
        const [path, task, ...days] = Bun.argv.slice(1);
        for (const date of days) {
          const start = performance.now();
          const work = Array.from(date).reverse().join("");
          const writer = {
            run_id: process.env.COUNCIL_RUN_ID, attempt: Number(process.env.GITHUB_RUN_ATTEMPT),
            pipeline_name: "council", task_name: task, shard: 0, git_sha: process.env.GITHUB_SHA,
          };
          const response = await fetch(new URL(path, process.env.IDHAZH_MACHINE_API_ORIGIN), {
            method: "POST", headers: { "content-type": "application/json" }, redirect: "error",
            body: JSON.stringify({ date, writer, measurement: {
              task_kind: "workflow-task", outcome: "success", elapsed_ms: performance.now() - start,
            } }),
          });
          appendFileSync("days.jsonl", JSON.stringify({ work, date, status: response.status, receipt: await response.json() }) + "\\n");
        }
      `, RECORD_TASK_PERFORMANCE_PATH, phase === "draw" ? `prepare-${GUARDRAILS_JUDGE_ID}` : `settle-${GUARDRAILS_JUDGE_ID}`,
      day, otherDay, unselectedDay,
    ] })).toBe(0);
    const rows = (await readFile(join(root, "days.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ date: day, status: 200, receipt: { row: { date: day, host_unit_id: null } } });
    expect(rows[1]).toMatchObject({ date: otherDay, status: 200, receipt: { row: { date: otherDay, host_unit_id: null } } });
    expect(rows[2]).toMatchObject({ date: unselectedDay, status: 403 });
  }, false);
});

test.skipIf(process.platform !== "linux")("a signal reaches the actual work process without a restart", async () => {
  await withFixture(async root => {
    for (const [signal, status] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
      const caller = Bun.spawn([process.execPath, entry, "run", "--", ...worker, "hold"], {
        cwd: root, env: { ...envBase, GITHUB_JOB: "job_bounds" }, stderr: "pipe", stdout: "pipe",
      });
      const stdout = caller.stdout.getReader();
      try {
        const readiness = await Promise.race([
          stdout.read(), Bun.sleep(10_000).then(() => { throw new Error("Work did not start"); }),
        ]);
        expect(new TextDecoder().decode(readiness.value)).toContain("work started");
        const entries = (await readFile(join(root, "work.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line));
        const child = entries.at(-1);
        expect(child.pid).not.toBe(caller.pid);
        expect(child.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
        caller.kill(signal);
        expect(await caller.exited).toBe(status);
        expect(readProcessIdentity(child.pid, (await loadConfig(join(root, "config", "host-probes.json"))).max_proc_bytes, {}).value)
          .toBeNull();
        const after = (await readFile(join(root, "work.jsonl"), "utf8")).trim().split("\n");
        expect(after).toHaveLength(signal === "SIGINT" ? 1 : 2);
      } finally {
        if (caller.exitCode === null) caller.kill("SIGTERM");
        await caller.exited;
        await stdout.cancel();
      }
    }
  });
});

test.each(["absent", "unverified", "lost-worker"] as const)(
  "a failed judge preserves its failure when opening evidence is %s", async opening => {
  await withFixture(async root => {
    const child = Bun.spawn([process.execPath, "-e", `
      for await (const input of process.stdin) {
        let value = 0;
        for (let index = 0; index < 500_000; index++) value = (value + index) % 997;
        console.log(input.length, value);
      }
    `], { cwd: root, stdin: "pipe", stdout: "pipe", stderr: "inherit" });
    const stdout = child.stdout.getReader();
    const env = { ...envBase, GITHUB_JOB: "judge" };
    const identity = {
      ...invocation, date: day, judge_id: GUARDRAILS_JUDGE_ID, shard: 0, shards: 1, preparation_sha256: "0".repeat(64),
    };
    const startup = PreparedJudgeStartupSchema.parse({
      identity, trial: false, deadline_uptime_ms: 1,
      model: { models_file: "models/model.json", preset_sha256: "0".repeat(64), model_id: "fixture-model", weights_sha256: "1".repeat(64) },
    });
    const processPin = readProcessIdentity(child.pid, (await loadConfig(join(root, "config", "host-probes.json"))).max_proc_bytes, {});
    if (processPin.value === null && process.platform === "linux") throw new Error("Actual test worker must be live");
    const target = processPin.value === null ? undefined : { pid: child.pid, start_ticks: processPin.value.start_ticks };
    const workError = new Error("Judge work failed");
    let commands = 0;
    let close: unknown;
    const task = `judge-${GUARDRAILS_JUDGE_ID}`;
    const store = join(root, "backend", "var", "council", "outgoing", `shard-${GUARDRAILS_JUDGE_ID}-${day}-0`);
    const receipts = join(store, "machine-receipts", day);
    try {
      if (opening === "unverified") {
        await mkdir(receipts, { recursive: true });
        await writeFile(join(receipts, `council-${task}-0-host-fingerprint.json`), "{}");
      }
      await withMachineRecording({
        root, env, scope: {
          execution: { ...invocation, pipeline_name: "council", shard: 0, runner_job: "judge", accounting_days: [day] },
          memoryEnabled: false,
        },
        request: async ({ origin, stateRoot, timeoutMs, maxResponseBytes, signal }) => {
          await expect(measureCouncilJudge({
            root, startup, signal, pid: child.pid, env: {
              IDHAZH_MACHINE_API_ORIGIN: origin, IDHAZH_MACHINE_API_STATE_ROOT: stateRoot,
              IDHAZH_MACHINE_API_TIMEOUT_MS: String(timeoutMs), IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES: String(maxResponseBytes),
            },
            execute: async progress => {
              progress.outcome = "error";
              commands += 1;
              child.stdin.write("work\n");
              await child.stdin.flush();
              expect(new TextDecoder().decode((await stdout.read()).value)).toMatch(/^5 \d+\n/);
              if (opening === "lost-worker") {
                await child.stdin.end();
                expect(await child.exited).toBe(0);
              }
              throw workError;
            },
            send: async request => {
              const response = await fetch(request, { timeout: false });
              const path = new URL(request.url).pathname;
              if (path === START_TASK_PROFILE_PATH) {
                expect(StartTaskProfileResponseSchema.parse(await response.clone().json())).toMatchObject({ status: "started", target });
              }
              if (path === STOP_TASK_PROFILE_PATH) close = StopTaskProfileResponseSchema.parse(await response.clone().json());
              return response;
            },
          })).rejects.toBe(workError);
        },
      });
      expect(commands).toBe(1);
      const terminalFile = Bun.file(join(receipts, `council-${task}-0-task-performance.json`));
      if (opening === "unverified") {
        expect(close).toBeUndefined();
        expect(await terminalFile.exists()).toBe(false);
        return;
      }
      if (target === undefined) expect(close).toBeUndefined();
      else if (opening === "lost-worker") {
        expect(close).toMatchObject({ status: "stopped", end_reason: "owner_exited" });
      } else {
        expect(close).toMatchObject({
          status: "stopped", end_reason: "explicit_stop",
          profile: { outcome: "error", processes: { worker: { closing: target }, server: { closing: { pid: null } } } },
        });
      }
      const terminal = await terminalFile.json();
      const entries = Object.entries(terminal.writes);
      expect(entries).toHaveLength(1);
      const [path, digest] = entries[0]!;
      const bytes = await readFile(join(store, path));
      const proof = await verifyPrivateRawFile(bytes, path.split("/").at(-1)!.replace(/\.parquet$/, ""), {
        name: "task-performance", family: "task-performance", grain: "raw-and-compact", prefix: ["task-performance"], lifecycle_status: "active",
      }, day, { schema: CurrentTaskPerformanceRowSchema, schemaVersion: TASK_PERFORMANCE_VERSION });
      expect(terminal.identity).toEqual({ ...invocation, job: null, pipeline_name: "council", task_name: task, shard: 0, producer: "host-probes" });
      expect(path).toBe(`state/${proof.receipt.path}`);
      expect(digest).toBe(measureBytes(bytes).sha256);
      expect(proof.rows[0]?.row).toMatchObject({
        work_window: "ready-work", completed_count: null, outcome: "error", host_unit_id: null,
        elapsed_ms: expect.any(Number), worker_rss_peak_kib: null,
        worker_cpu_time_ms: target !== undefined && opening !== "lost-worker" ? expect.any(Number) : null,
        model_calls: null, tokens_in: null, "llamacpp:prompt_tokens_total": null,
      });
    } finally {
      if (child.exitCode === null) await child.stdin.end();
      await stdout.cancel();
      await child.exited;
    }
  }, false);
});
