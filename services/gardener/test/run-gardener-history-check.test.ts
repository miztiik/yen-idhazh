/** Does the history check's owner print the six step-output lines for a data root beside its checkout, keep a measured check's bundle, and refuse with one code, the file and rule of a refused input, and an exit status? */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServerEvidenceSchema, serverEvidenceFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { z } from "zod";
import { HISTORY_CONTROL_BUNDLE } from "../src/name-history-control-bundle";
import { UNPREPARED_WARNING } from "../src/read-gardener-control-run";
import { writeCommittedFile } from "./build-gardener-config";
import { readOperationBundle } from "./build-control-evidence";
import { buildMeasuredRoot, COMMITTED_CONFIG, makeCheckoutRoot, removeCheckoutRoots, REVISION, writeServiceConfig } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

const CLI = fileURLToPath(new URL("../src/run-gardener-history-check.ts", import.meta.url));
const EVIDENCE = `backend/var/gardener/history/check/${serverEvidenceFilename("gardener")}`;
const CHECKPOINT = "corpus/test-owner/squash-main-history.meta.json";
// Text no line the owner prints may repeat: what a file held is never part of a refusal.
const MARKER = "marker-text-from-the-file";
// A day that is not the day the test runs: the evidence is dated by the control run id, never by the clock.
const CONTROL_ID = "2026-11-30-17";
// What the workflow gives a measured check: the machine runtime prepared on an Actions runner, and the control run id.
const MEASURED = { GITHUB_ACTIONS: "true", IDHAZH_MACHINE_APIS_READY: "true", RUN_ID: CONTROL_ID };
// Nothing the runner set for this test run may steer the owner, so only what a case names is in its environment.
const STEERING = /^(?:GITHUB_|IDHAZH_MACHINE_|RUN_ID$|FORCE$|BUN_OPTIONS$)/;
const inheritedEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !STEERING.test(name)));

const exists = (path: string) => stat(path).then(() => true, () => false);

async function runOwner(root: string, args: readonly string[], env: Record<string, string> = {}) {
  const child = Bun.spawn([process.execPath, CLI, ...args], {
    cwd: root, stdout: "pipe", stderr: "pipe",
    env: { ...inheritedEnv, GITHUB_SHA: REVISION, GITHUB_RUN_ID: "17", GITHUB_RUN_ATTEMPT: "1", ...env },
  });
  try {
    const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { stdout, stderr, exitCode, lines: stderr.split("\n") };
  } finally {
    child.kill();
  }
}

const lastLine = (lines: readonly string[]) => lines.filter(line => line !== "").at(-1);

async function buildCodeRoot(): Promise<string> {
  const root = await makeCheckoutRoot();
  await writeServiceConfig(root);
  return root;
}

/** The data root the history job checks out beside its code, as the owner is told it: the files the check reads and a git folder. */
async function buildDataRoot(checkpoint: unknown): Promise<string> {
  const root = await makeCheckoutRoot();
  await mkdir(join(root, ".git"));
  await writeCommittedFile(root, "config/gardener/squash-main-history.json", JSON.stringify({
    dry_run: false, every_days: 30, kind: "history", lifecycle_status: "active", max_deletes_per_run: null, owns: ["corpus"],
    window: { unit: "days", value: 60 },
  }));
  await writeCommittedFile(root, "config/corpus-harvester/harvest-corpus.json", JSON.stringify({ dataset_root: "corpus/test-owner" }));
  await writeCommittedFile(root, CHECKPOINT, JSON.stringify(checkpoint));
  return `../${basename(root)}`;
}

const readEvidence = async (root: string) =>
  createServerEvidenceSchema(z.never()).parse(JSON.parse(await readFile(join(root, EVIDENCE), "utf8")));

const readBundle = (root: string) => readOperationBundle(root, HISTORY_CONTROL_BUNDLE, "history", "check-history-eligibility", CONTROL_ID);

describe("the check of a data root beside the checkout", () => {
  test("prints the six step-output lines and nothing else on stdout, forced, and warns on stderr that it is unmeasured", async () => {
    const root = await buildCodeRoot();
    const data = await buildDataRoot({ last_run: "2999-12-31" });
    const dayBefore = new Date().toISOString().slice(0, 10);

    const owner = await runOwner(root, ["--history-root", data], { FORCE: "true", GITHUB_ACTIONS: "true" });

    const today = /^today=(.*)$/m.exec(owner.stdout)?.[1] ?? "";
    expect([dayBefore, new Date().toISOString().slice(0, 10)]).toContain(today);
    const boundary = new Date(Date.parse(today) - 60 * 86_400_000).toISOString().slice(0, 10);
    expect(owner.stdout).toBe(`due=true\nkeep_days=60\ntoday=${today}\nboundary=${boundary}\nlast_run=2999-12-31\nlifecycle_status=active\n`);
    expect(owner.lines).toContain(UNPREPARED_WARNING);
    expect(owner.exitCode).toBe(0);
    expect(await readEvidence(root)).toMatchObject({ group: "gardener", run_id: "17", startup: "ready", shutdown: "stopped", exit_code: 0, error_code: null });
    expect(await exists(join(root, HISTORY_CONTROL_BUNDLE))).toBe(false);
  }, 180_000);

  test("measured, keeps the opening and the check's linked reading in the bundle the history job shares", async () => {
    const root = await buildMeasuredRoot();
    const data = await buildDataRoot({ last_run: null });

    const owner = await runOwner(root, ["--history-root", data], MEASURED);

    expect(owner.stdout).toStartWith("due=true\n");
    expect(owner.stdout).toContain("\nlast_run=never\n");
    expect(owner.lines).not.toContain(UNPREPARED_WARNING);
    expect(owner.exitCode).toBe(0);
    const kept = await readBundle(root);
    expect(kept.opening?.row).toMatchObject({ date: "2026-11-30", job: "history", pipeline_name: "gardener", task_name: "history", shard: 0 });
    expect(kept.task?.row).toMatchObject({ outcome: "success", task_kind: "workflow-task", host_unit_id: kept.opening?.envelope.unit_id });
    // The checking process is profiled where Linux offers /proc, so the machine's and the worker's CPU and RAM are read.
    const read = process.platform === "linux" ? expect.any(Number) : null;
    expect(kept.task?.row).toMatchObject({ machine_cpu_busy_pct: read, worker_cpu_time_ms: read, worker_rss_peak_kib: read, machine_memory_available_min_kib: read });
  }, 240_000);

  test("measured over a checkpoint with no stamp records the check as an error, prints no answer and names the file and rule", async () => {
    const root = await buildMeasuredRoot();
    const data = await buildDataRoot({ pruned_date: MARKER });

    const owner = await runOwner(root, ["--history-root", data], MEASURED);

    expect(owner.stdout).toBe("");
    expect(lastLine(owner.lines)).toBe(`CONFIG_REFUSED ${CHECKPOINT} last-run-missing`);
    expect(owner.stderr).not.toContain(MARKER);
    expect(owner.exitCode).toBe(2);
    const kept = await readBundle(root);
    expect(kept.task?.row).toMatchObject({ outcome: "error", host_unit_id: kept.opening?.envelope.unit_id });
  }, 240_000);
});

describe("a check that is refused", () => {
  test.each([
    ["a FORCE that is neither true nor false", (data: string) => ["--history-root", data], { FORCE: "yes" }],
    ["the code root as its data root", () => ["--history-root", "."], {}],
    ["no data root", () => [], {}],
  ] satisfies [string, (data: string) => string[], Record<string, string>][])("for %s is INPUT before a child starts", async (_name, args, env) => {
    const root = await buildCodeRoot();
    const data = await buildDataRoot({ last_run: null });

    const owner = await runOwner(root, args(data), env);

    expect(owner.stdout).toBe("");
    expect(lastLine(owner.lines)).toBe("INPUT");
    expect(owner.exitCode).toBe(2);
    expect(await exists(join(root, EVIDENCE))).toBe(false);
  }, 180_000);

  test("by its own clock ends as CANCELLED with exit 2 and no step output", async () => {
    const root = await buildCodeRoot();
    const committed = JSON.parse(await readFile(join(COMMITTED_CONFIG, "gardener-service.json"), "utf8"));
    await writeCommittedFile(join(root, "config"), "gardener-service.json", JSON.stringify({ ...committed, history_check_timeout_ms: 1 }));
    // Five million numbers keep the child reading the checkpoint long past any timer's first tick.
    const data = await buildDataRoot({ last_run: null, padding: new Array<number>(5_000_000).fill(0) });

    const owner = await runOwner(root, ["--history-root", data]);

    expect(owner.stdout).toBe("");
    expect(lastLine(owner.lines)).toBe("CANCELLED");
    expect(owner.exitCode).toBe(2);
    expect(await readEvidence(root)).toMatchObject({ shutdown: "stopped", error_code: "CANCELLED" });
  }, 180_000);

  test("by a fault nothing named ends as a crash line that quotes no text, with exit 1", async () => {
    const root = await buildCodeRoot();
    const data = await buildDataRoot({ last_run: null });
    // A file where the run keeps its evidence folder: the owner meets an error that no code of its own names.
    await writeCommittedFile(root, "backend/var/gardener/history/check", MARKER);

    const owner = await runOwner(root, ["--history-root", data]);

    expect(owner.stdout).toBe("");
    expect(lastLine(owner.lines)).toMatch(/^GARDENER_TASK_FAILED Error( at [\w./-]+:\d+)?$/);
    expect(owner.stderr).not.toContain(MARKER);
    expect(owner.exitCode).toBe(1);
  }, 180_000);
});
