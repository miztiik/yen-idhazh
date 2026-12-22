/** Does the owner CLI print the planner's four step outputs through a real child, measure the plan when it can without changing them, and refuse with one code, the file and rule of a refused config, and an exit status? */
import { afterAll, describe, expect, test } from "bun:test";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServerEvidenceSchema, serverEvidenceFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { z } from "zod";
import { formatGardenerPlanOutputs } from "../src/format-gardener-plan-outputs";
import { planGardenerShards } from "../src/plan-gardener-shards";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { buildDeclaration, writeCommittedFile, writeGarden } from "./build-gardener-config";
import { readPlanBundle } from "./build-control-evidence";
import {
  buildMeasuredRoot, COMMITTED_CONFIG, copyCommittedGarden, makeCheckoutRoot, removeCheckoutRoots, REVISION, writeServiceConfig,
} from "./build-gardener-service";

afterAll(removeCheckoutRoots);

const CLI = fileURLToPath(new URL("../src/run-gardener-plan.ts", import.meta.url));
const EVIDENCE = "backend/var/gardener/plan";
const SCHEDULED = { event: "schedule", telemetry_proof: false, force: false };
const PROOF = { event: "workflow_dispatch", telemetry_proof: true, force: false };
// Text no line the owner prints may repeat: what a committed file said is never part of a refusal.
const MARKER = "marker-text-from-the-file";
// Nothing the runner set for this test run may steer the owner, so only what a case names is in its environment.
const STEERING = /^(?:GITHUB_|IDHAZH_MACHINE_|RUN_ID$|BUN_OPTIONS$)/;
const inheritedEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !STEERING.test(name)));

async function runOwner(root: string, env: Record<string, string>) {
  const child = Bun.spawn([process.execPath, CLI], {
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

async function buildCommittedRoot(): Promise<string> {
  const root = await makeCheckoutRoot();
  await writeServiceConfig(root);
  await copyCommittedGarden(root);
  return root;
}

async function expectedOutputs(dispatch: typeof SCHEDULED): Promise<string> {
  const { plan, history_allowed } = planGardenerShards(await readGardenerDeclarations(COMMITTED_CONFIG), dispatch);
  return `${formatGardenerPlanOutputs(plan, history_allowed).join("\n")}\n`;
}

describe("the owner over the committed declarations", () => {
  test("prints exactly the four lines the pure planner prints, leaves its evidence, and exits 0", async () => {
    const root = await buildCommittedRoot();

    const owner = await runOwner(root, { GITHUB_EVENT_NAME: "schedule" });

    expect(owner.stdout).toBe(await expectedOutputs(SCHEDULED));
    expect(owner.stdout.split("\n")).toHaveLength(5);
    expect(owner.exitCode).toBe(0);
    const evidence = createServerEvidenceSchema(z.never()).parse(JSON.parse(await readFile(join(root, EVIDENCE, serverEvidenceFilename("gardener")), "utf8")));
    expect(evidence).toMatchObject({ group: "gardener", run_id: "17", startup: "ready", shutdown: "stopped", exit_code: 0, error_code: null });
  }, 180_000);

  test("reads a manual dispatch's event file once and prints the narrowed plan, with history not allowed", async () => {
    const root = await buildCommittedRoot();
    await writeCommittedFile(root, "event.json", JSON.stringify({ inputs: { telemetry_proof: "true", force: "false" } }));

    const owner = await runOwner(root, { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_EVENT_PATH: join(root, "event.json") });

    expect(owner.stdout).toBe(await expectedOutputs(PROOF));
    expect(owner.stdout).toContain("history_allowed=false\n");
    expect(owner.exitCode).toBe(0);
  }, 180_000);
});

const BUNDLE = "backend/var/gardener/plan/control";
// A day that is not the day the test runs: the evidence is dated by the control run id, never by the clock.
const CONTROL_ID = "2026-11-30-17";
// What the workflow gives a measured plan: the machine runtime prepared on an Actions runner, and the control run id it minted.
const MEASURED = { GITHUB_EVENT_NAME: "schedule", GITHUB_ACTIONS: "true", IDHAZH_MACHINE_APIS_READY: "true", RUN_ID: CONTROL_ID };
const UNPREPARED_WARNING = "::warning title=Task Performance::Machine API runtime was not prepared";

const exists = (path: string) => stat(path).then(() => true, () => false);

const readBundle = (root: string) => readPlanBundle(root, BUNDLE, CONTROL_ID);

describe("the measured plan", () => {
  test("keeps the opening fingerprint and its own reading as a bundle the verifier admits, and prints the same four lines", async () => {
    const root = await buildMeasuredRoot();

    const owner = await runOwner(root, MEASURED);

    expect(owner.stdout).toBe(await expectedOutputs(SCHEDULED));
    expect(owner.exitCode).toBe(0);
    expect(owner.lines).not.toContain(UNPREPARED_WARNING);
    const kept = await readBundle(root);
    expect(kept.opening?.row).toMatchObject({ date: "2026-11-30", job: "plan", pipeline_name: "gardener", task_name: "plan", shard: 0 });
    expect(kept.task?.row).toMatchObject({ outcome: "success", task_kind: "workflow-task", host_unit_id: kept.opening?.envelope.unit_id });
    // The planning process is profiled where Linux offers /proc, so the machine's and the worker's CPU and RAM are read.
    const read = process.platform === "linux" ? expect.any(Number) : null;
    expect(kept.task?.row).toMatchObject({ machine_cpu_busy_pct: read, worker_cpu_time_ms: read, worker_rss_peak_kib: read, machine_memory_available_min_kib: read });
    expect(kept.task?.row).toMatchObject({ elapsed_ms: expect.any(Number) });
    // The listener's events reach the owner's log as events; none of them is refused.
    expect(owner.stderr).toContain('"type":"host_fingerprint_completed"');
    expect(owner.stderr).toContain('"type":"host_probe_completed"');
    expect(owner.stderr).not.toContain("CHILD_DIAGNOSTIC_INVALID");
    // The fingerprint was taken on the run's trace, so its events can be tied to the run.
    const events = owner.stderr.split("\n").filter(line => line.startsWith("{"))
      .map(line => JSON.parse(line) as { type?: string; traceparent?: string; data?: { group?: string } });
    const traceOf = (found: (typeof events)[number] | undefined) => found?.traceparent?.split("-")[1];
    const runTrace = traceOf(events.find(event => event.data?.group === "gardener"));
    expect(runTrace).toMatch(/^[0-9a-f]{32}$/);
    expect(traceOf(events.find(event => event.type === "host_fingerprint_completed"))).toBe(runTrace);
  }, 240_000);

  test("on a runner that did not prepare the machine runtime plans unmeasured: the same four lines, the fixed warning on stderr only, and no bundle", async () => {
    const root = await buildMeasuredRoot();

    const owner = await runOwner(root, { ...MEASURED, IDHAZH_MACHINE_APIS_READY: "" });

    expect(owner.stdout).toBe(await expectedOutputs(SCHEDULED));
    expect(owner.stdout).not.toContain("::warning");
    expect(owner.lines).toContain(UNPREPARED_WARNING);
    expect(owner.exitCode).toBe(0);
    expect(await exists(join(root, BUNDLE))).toBe(false);
  }, 180_000);

  test("whose opening fingerprint fails is still the same plan, with an unlinked reading kept and no text of the machine's own failure in the owner's log", async () => {
    const root = await buildMeasuredRoot({ fingerprintInputBytes: 1 });

    const owner = await runOwner(root, MEASURED);

    expect(owner.stdout).toBe(await expectedOutputs(SCHEDULED));
    expect(owner.exitCode).toBe(0);
    expect(owner.stderr).toContain("GARDENER_FINGERPRINT_FAILED");
    // The recorder's own line carries a reason in free text. The owner may only log that such a line was not valid.
    expect(owner.stderr).not.toContain("machine_telemetry_host_fingerprint_failed");
    expect(owner.stderr).not.toContain("Fingerprint HTTP");
    const kept = await readBundle(root);
    expect(kept.opening).toBeUndefined();
    expect(kept.task?.row).toMatchObject({ outcome: "success", host_unit_id: null });
  }, 240_000);

  test("of a plan its config refuses records that as the task's error, keeps its bundle, and still ends with the refusal and exit 2", async () => {
    const root = await buildMeasuredRoot();
    await writeCommittedFile(join(root, "config"), "gardener/traces.json", JSON.stringify({ ...buildDeclaration("retention"), kind: MARKER }));

    const owner = await runOwner(root, MEASURED);

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(line => line !== "").at(-1)).toBe("CONFIG_REFUSED config/gardener/traces.json invalid_union@kind");
    expect(owner.stderr).not.toContain(MARKER);
    expect(owner.exitCode).toBe(2);
    const kept = await readBundle(root);
    expect(kept.task?.row).toMatchObject({ outcome: "error", host_unit_id: kept.opening?.envelope.unit_id });
  }, 240_000);

  test("under a run id that is not this run's is refused as INPUT before any child is started", async () => {
    const root = await buildMeasuredRoot();

    const owner = await runOwner(root, { ...MEASURED, RUN_ID: "2026-11-30-18" });

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(line => line !== "").at(-1)).toBe("INPUT");
    expect(owner.exitCode).toBe(2);
    expect(await exists(join(root, EVIDENCE, serverEvidenceFilename("gardener")))).toBe(false);
  }, 180_000);
});

describe("a refused run", () => {
  test("a dispatch that forces a telemetry proof prints no step output, ends with the code INPUT and exits 2", async () => {
    const root = await buildCommittedRoot();
    await writeCommittedFile(root, "event.json", JSON.stringify({ inputs: { telemetry_proof: "true", force: "true" } }));

    const owner = await runOwner(root, { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_EVENT_PATH: join(root, "event.json") });

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(line => line !== "").at(-1)).toBe("INPUT");
    expect(owner.exitCode).toBe(2);
  }, 180_000);

  test("a declaration that breaks its contract prints no step output, ends with CONFIG_REFUSED, its file and the rule, and exits 2", async () => {
    const root = await makeCheckoutRoot();
    await writeServiceConfig(root);
    await writeGarden(join(root, "config"), 2, { traces: buildDeclaration("retention"), seen: buildDeclaration("retention") });
    await writeCommittedFile(join(root, "config"), "gardener/seen.json", JSON.stringify({ ...buildDeclaration("retention"), kind: MARKER }));

    const owner = await runOwner(root, { GITHUB_EVENT_NAME: "schedule" });

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(line => line !== "").at(-1)).toBe("CONFIG_REFUSED config/gardener/seen.json invalid_union@kind");
    expect(owner.stderr).not.toContain(MARKER);
    expect(owner.exitCode).toBe(2);
  }, 180_000);

  test("a run with no revision is refused as INPUT before any child is started", async () => {
    const root = await buildCommittedRoot();

    const owner = await runOwner(root, { GITHUB_EVENT_NAME: "schedule", GITHUB_SHA: "" });

    expect(owner.stdout).toBe("");
    expect(owner.lines.filter(line => line !== "").at(-1)).toBe("INPUT");
    expect(owner.exitCode).toBe(2);
    expect(await Bun.file(join(root, EVIDENCE, serverEvidenceFilename("gardener"))).exists()).toBe(false);
  }, 180_000);
});
