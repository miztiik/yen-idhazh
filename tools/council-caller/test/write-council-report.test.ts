/** Compare saved current-attempt evidence, the collector's own report and the Actions finalizer. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFile, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CurrentTaskPerformanceRowContract, TASK_PERFORMANCE_VERSION } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings } from "@idhazh/task-performance/config";
import { captureCouncilRunner } from "../src/run-council-machine-task";
import { collectorEventFile, reportIncoming, reportMachineFile, reportSlots, reportWriter } from "../src/council-report-slots";
import { readCouncilReport } from "../src/read-council-report";
import { retainCouncilMachineFile } from "../src/retain-council-machine-evidence";
import { writeCouncilReport } from "../src/write-council-report";
import { councilEvents, councilExit } from "../src/write-council-events";
import { collectOnSeparateOrigin } from "./collect-on-separate-origin";
import { configureMachineOracle } from "./prepare-council-machine-oracle";
import { DAY, git, oracleArchive, prepareOracle, RUN } from "./prepare-council-oracle";

let directory: Awaited<ReturnType<typeof oracleArchive>>;
beforeAll(async () => { directory = await oracleArchive(); });
afterAll(async () => { if (directory !== undefined) await rm(directory.scratch, { recursive: true }); });

test("a genuine empty preparation reports no work; only the finalizer appends the workflow summary", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "active", empty: true, reporting: true });
  const { root } = oracle;
  const summary = join(root, "workflow-summary.md");
  const env = { ...oracle.reportEnv(0, "skipped"), GITHUB_STEP_SUMMARY: summary };
  await configureMachineOracle(root);
  expect(await captureCouncilRunner({ root, env: { ...env, IDHAZH_MACHINE_APIS_READY: "true" } })).toBeDefined();
  const native = await collectOnSeparateOrigin({
    root, env: { ...env, IDHAZH_MACHINE_APIS_READY: "true", COUNCIL_RETAIN_REPORT_EVIDENCE: "true" },
    expected: 0, machine: true,
  });
  expect(native.events.find(event => event.event === "night-published")).toMatchObject({ landing: "landed", pushes: 1 });
  if (process.platform === "linux") {
    expect(native.paths.some(path => path.startsWith("state/raw/task-performance/"))).toBe(true);
  }
  const ledger = "task-performance";
  const date = RUN.slice(0, 10);
  const identity = { run_id: RUN, pipeline_name: "council", task_name: "job_bounds", shard: 0 };
  const writer = { ...identity, attempt: 1, job: null, producer: TASK_PERFORMANCE_PRODUCER, git_sha: oracle.sha };
  const rowContract = CurrentTaskPerformanceRowContract;
  const outputRoot = join(root, "backend", "var", "report-task-state");
  const recorded = await persistLedger({
    ledger, rowContract, outputRoot, writerContext: writer, period: { tier: "raw", covers: date },
    registryEntry: { name: ledger, family: ledger, grain: "raw-and-compact", prefix: [ledger], lifecycle_status: "active" },
    ledgerSettings: (await loadTaskPerformanceSettings(join(root, "config", "idhazh.json"))).ledger,
    rows: [rowContract.schema.parse({
      ...identity, date, version: TASK_PERFORMANCE_VERSION, task_kind: "workflow-task", outcome: "success", elapsed_ms: 5,
      machine_memory_available_min_kib: 0, machine_memory_total_kib: 16384,
      task_cgroup: null, process_measurements: null, process_inventory_coverage: null,
    })],
  });
  const receipt = recorded.status === "written" ? recorded.files[0] : undefined;
  if (receipt === undefined) throw new Error("Expected the verified bounds task file");
  await retainCouncilMachineFile({
    root, store: reportIncoming, date, writer, ledger,
    file: { receipt, bytes: await readFile(join(outputRoot, receipt.path)) },
  });
  expect(await Bun.file(summary).exists()).toBe(false);
  const logs = await writeCouncilReport(root, env);
  const text = await readFile(summary, "utf8");
  expect(text.match(/### Council night:/g)).toHaveLength(1);
  expect(text).toContain("Council night: exit 0 `ok`");
  expect(text).toContain(`| ${DAY} | nothing to do | no judging work | nothing to do |`);
  expect(text).toContain("Publication: `landed`");
  expect(text).toContain("| Collection | 2026-12-06 | Opening hardware | Verified");
  expect(text).toContain(`| Job bounds | ${date} | job&#95;bounds | Verified; 5 ms; `
    + "lowest sampled available RAM on the runner: 0 KiB (16,384 KiB total in that sample) |");
  expect(text).toContain("Collection: machine");
  expect(text).toContain("(not retained)");
  expect(text).toContain("Server observations unavailable: Job bounds; Planning.");
  expect(logs.filter(line => line.startsWith("::error"))).toEqual([]);
  expect(git(root, "--git-dir", oracle.origin, "rev-parse", "refs/heads/main")).toBe(oracle.sha);
  const saved = join(root, reportSlots({ job: "save_council_results" }).outgoing, reportMachineFile);
  const machine = await Bun.file(saved).json();
  expect(machine).toMatchObject({ group: "machine", run_id: "1000", attempt: 1, startup: "ready", shutdown: "stopped" });
  expect(await Bun.file(join(saved, "..", machine.log_filename)).exists()).toBe(false);
  expect(await Bun.file(join(root, collectorEventFile)).text()).toContain(`"run_id":"${RUN}"`);
});

test("a current admitted cell with only verification stays incomplete; foreign or altered proof is rejected", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "active", reporting: true });
  const { root } = oracle;
  oracle.verify();
  await oracle.stageWorker();
  const env = oracle.reportEnv(1, "failure");
  await councilEvents(root, collectorEventFile)({ event: "program-finished", program: "publish", code: 1, ...councilExit[1] });
  const writer = reportWriter(oracle.workerEnv());
  const slots = reportSlots(writer);
  const bundle = join(root, "backend", "var", "council", "incoming", slots.artifact!);
  const seal = join(bundle, slots.seal);
  const eventPath = join(bundle, slots.events!);
  const original = await readFile(seal);
  const read = async (scenario: string) => {
    const summary = join(root, `${scenario}.md`);
    const logs = await writeCouncilReport(root, { ...env, GITHUB_STEP_SUMMARY: summary });
    return { text: await readFile(summary, "utf8"), annotations: logs.filter(line => line.startsWith("::error")) };
  };
  const incomplete = await read("verification-only");
  expect(incomplete.text).toContain("Council night: exit 1 `failed`");
  expect(incomplete.text).toContain("(starts at 0): **no report**");
  expect(incomplete.annotations).toContain(`::error title=model-guardrails-judge::${DAY} shard 0: no report`);

  const previousAttempt = JSON.parse(original.toString());
  previousAttempt.invocation.attempt = 2;
  await writeFile(seal, JSON.stringify(previousAttempt));
  const foreign = await read("foreign-attempt");
  expect(foreign.text).toContain("(starts at 0): **invalid report**");
  expect(foreign.annotations).toContain(`::error title=model-guardrails-judge::${DAY} shard 0: invalid report`);

  await writeFile(seal, original);
  await appendFile(eventPath, '{"event":"diagnostic","message":"::error title=foreign::SOURCE-TEXT"}\n');
  const altered = await read("altered-events");
  expect(altered.text).toContain("(starts at 0): **invalid report**");
  expect(`${altered.text}\n${altered.annotations.join("\n")}`).not.toMatch(/SOURCE-TEXT|title=foreign/);
  await rm(seal);
  expect((await read("unsealed-events")).text).toContain("(starts at 0): **no report**");
});

test("missing and cancelled collection never read a terminal result from diagnostics or another slot", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "active", reporting: true });
  const { root } = oracle;
  const summary = join(root, "partial.md");
  const env = { ...oracle.reportEnv(1, "cancelled"), GITHUB_STEP_SUMMARY: summary };
  const absent = await readCouncilReport(root, env);
  expect(absent.collector.state).toBe("missing");
  expect(absent.dates[0]?.preparation).toEqual({ state: "recorded", value: "ready" });
  const undispatched = await readCouncilReport(root, { ...env, COUNCIL_MATRIX: "[]", COUNCIL_UNITS_RESULT: "skipped" });
  expect(undispatched.dates[0]?.judging[0]?.report.state).toBe("not_dispatched");

  await councilEvents(root, collectorEventFile)({ event: "program-finished", program: "publish", code: 1, ...councilExit[1] });
  const captured = await readFile(join(root, collectorEventFile), "utf8");
  expect(captured).toContain('"program":"publish"');
  const mismatched = await readCouncilReport(root, { ...env, COUNCIL_COLLECTOR_EXIT: "3" });
  expect(mismatched.collector.state).toBe("invalid");
  await writeFile(join(root, collectorEventFile), captured.split(/\r?\n/).filter(line => !line.includes('"program-finished"')).join("\n"));
  await writeCouncilReport(root, { ...env, COUNCIL_COLLECTOR_OUTCOME: "cancelled", COUNCIL_COLLECTOR_EXIT: "" });
  const partial = await readFile(summary, "utf8");
  expect(partial).toContain("Council night: cancelled");
  expect(partial).toContain("Upstream cancellation: judging.");
  expect(partial).not.toContain("Publication:");
  expect(partial).not.toContain("exit 0 `ok`");
  expect(partial).toContain("(starts at 0): **no report**");

  await rm(join(root, collectorEventFile));
  const emit = councilEvents(root, collectorEventFile);
  await emit({ event: "publication-observation", run_id: RUN, dates: [DAY], landing: "landed", code: 1, writes: 1 });
  await emit({ event: "program-finished", program: "publish", code: 1, ...councilExit[1] });
  const observed = join(root, "observed.md");
  await writeCouncilReport(root, { ...oracle.reportEnv(1, "failure"), GITHUB_STEP_SUMMARY: observed });
  expect(await readFile(observed, "utf8")).toContain("Publication: `landed`; 1 write; push count unavailable.");
});
