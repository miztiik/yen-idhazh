/** Does the shard owner, over a real child and real git, run one planned shard of the shipped tasks, land it, and leave the events, the job summary and the exit status each ending earns? */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServerEvidenceSchema, serverEvidenceFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { z } from "zod";
import { readGardenerEventLine } from "../src/read-gardener-event";
import { UNPREPARED_WARNING } from "../src/read-gardener-control-run";
import { buildDeclaration, writeCommittedFile } from "./build-gardener-config";
import type { Declaration } from "./build-gardener-config";
import { writeMachineConfig, writeServiceConfig } from "./build-gardener-service";
import { LANDING_TIMEOUT_MS } from "./build-landing-fixture";
import type { LandingShard } from "./build-landing-fixture";
import { ShardWorld } from "./build-shard-world";
import type { Garden } from "./build-shard-world";
import { makeFolder, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const CLI = fileURLToPath(new URL("../src/run-gardener-shard.ts", import.meta.url));
const EVIDENCE = "backend/var/gardener/run-tasks";
const OWNER_TIMEOUT_MS = 300_000;
const WORKFLOW_RUN = "18012345678";
// Nothing the runner set for this test run may steer the owner, so only what a case names is in its environment.
const STEERING = /^(?:GITHUB_|IDHAZH_MACHINE_|RUN_ID$|SHARD$|BUN_OPTIONS$)/;

// The shipped task reads the owner's real clock, so the garden's days count back from the day the test runs: a trace of
// 12 days ago is past the window of 7 days, and one of yesterday is not.
const NOW = Date.now();
const dayBack = (days: number): string => new Date(NOW - days * 86_400_000).toISOString().slice(0, 10);
const traceFile = (day: string, name = "work-00"): string => `state/traces/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}/${day}-1-1-${name}.jsonl`;
const OLD = traceFile(dayBack(12));
const FRESH = traceFile(dayBack(1));
const STATE = { [OLD]: '{"old":"trace"}\n', [FRESH]: '{"new":"trace"}\n' };

const retention = (changes: Declaration): Declaration => buildDeclaration("retention", "active", { window: { unit: "days", value: 7 }, lookback: 26, max_deletes_per_run: null, ...changes });
const TRACES = retention({ dry_run: false, owns: ["state/traces"] });
const GARDEN: Garden = { tasks: { traces: TRACES }, state: STATE, attempts: 2 };

// One world at a time: each holds the process's git to its own sandbox, and a describe block's hooks run in turn.
function worldOf(garden: Garden): { get: () => ShardWorld } {
  let world: ShardWorld | undefined;
  beforeAll(async () => { world = await ShardWorld.create(garden); });
  afterAll(() => { world?.close(); });
  return { get: () => { if (world === undefined) throw new Error("the world is not built yet"); return world; } };
}

type Owned = Readonly<{ stdout: string; stderr: string; exitCode: number; lines: readonly string[]; summary: string | null; checkout: string }>;

// Every line the owner wrote that is a workflow command or a Gardener event, as the word a reader of the log would search for.
function marksOf(lines: readonly string[]): string[] {
  return lines.flatMap(line => {
    if (line.startsWith("::")) return [line];
    const read = readGardenerEventLine(line);
    return read.kind === "event" ? [read.event.type] : [];
  });
}

async function eventsOf(lines: readonly string[]) {
  return lines.flatMap(line => { const read = readGardenerEventLine(line); return read.kind === "event" ? [read.event] : []; });
}

/** Run the owner in this shard's checkout, the way the workflow's step does, and keep everything it wrote. */
async function runOwner(world: ShardWorld, shard: LandingShard, changes: Readonly<{ env?: Record<string, string | undefined>; config?: (settings: Record<string, unknown>) => Record<string, unknown> }> = {}): Promise<Owned> {
  await writeServiceConfig(shard.checkout);
  if (changes.config !== undefined) {
    const path = join(shard.checkout, "config", "gardener-service.json");
    await writeCommittedFile(join(shard.checkout, "config"), "gardener-service.json", JSON.stringify(changes.config(JSON.parse(await readFile(path, "utf8")))));
  }
  const folder = await makeFolder("gardener-job-");
  const page = join(folder, "step-summary.md");
  await Bun.write(page, "");
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(world.world.sandbox.env)) if (!STEERING.test(name)) env[name] = value;
  Object.assign(env, {
    GITHUB_ACTIONS: "true", GITHUB_JOB: "run-tasks", GITHUB_EVENT_NAME: "schedule", GITHUB_RUN_ID: WORKFLOW_RUN, GITHUB_RUN_ATTEMPT: "1",
    GITHUB_SHA: world.world.revisionOf(shard), GITHUB_STEP_SUMMARY: page, SHARD: "0", RUN_ID: `2026-09-27-${WORKFLOW_RUN}`,
  });
  for (const [name, value] of Object.entries(changes.env ?? {})) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
  const child = Bun.spawn([process.execPath, CLI], { cwd: shard.checkout, stdout: "pipe", stderr: "pipe", env });
  try {
    const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    const summary = await readFile(page, "utf8");
    return { stdout, stderr, exitCode, lines: stderr.split("\n"), summary: summary === "" ? null : summary, checkout: shard.checkout };
  } finally {
    child.kill();
  }
}

const lastLine = (owned: Owned): string | undefined => owned.lines.filter(line => line !== "").at(-1);
const evidenceOf = async (owned: Owned) => createServerEvidenceSchema(z.never()).parse(JSON.parse(await readFile(join(owned.checkout, EVIDENCE, serverEvidenceFilename("gardener")), "utf8")));

describe("a shard of the shipped traces task that lands", () => {
  const held = worldOf(GARDEN);

  // No case names IDHAZH_MACHINE_APIS_READY unless it prepares a runner, so each shard's first line says it was not.
  test("deletes the old trace and files its record as one commit, folds each task's lines into a group, and exits 0", async () => {
    const world = held.get();
    const shard = world.shard();

    const owned = await runOwner(world, shard);

    expect(owned.exitCode).toBe(0);
    expect(owned.stdout).toBe("");
    expect(marksOf(owned.lines)).toEqual([
      UNPREPARED_WARNING, "::group::traces (retention)", "gardener_task_planned", "gardener_window_chosen", "gardener_task_finished", "::endgroup::", "gardener_shard_published",
    ]);
    const [published] = (await eventsOf(owned.lines)).flatMap(event => event.type === "gardener_shard_published" ? [event.data] : []);
    expect(published).toMatchObject({
      severity: "info", shard: 0, run_id: `2026-09-27-${WORKFLOW_RUN}`, attempt: 1, tasks: ["traces"], failed_tasks: [], landing: "landed", push_try: 1, push_tries: 2,
      exit_code: 0, means: "no task failed", stale_paths: [], stopped_because: null,
    });
    expect(world.world.onOrigin(shard, OLD)).toBeNull();
    expect(world.world.onOrigin(shard, FRESH)).toBe('{"new":"trace"}\n');
    expect(world.world.onOrigin(shard, published?.record ?? "")).not.toBeNull();
    expect(world.world.git(shard.origin, "show", "--name-only", "--format=", "main").trim().split("\n").sort()).toEqual([OLD, published?.record ?? ""].sort());
    expect(owned.summary?.split("\n")[0]).toBe("### No task failed (exit 0)");
    expect(owned.summary).toContain(`landed on main on try 1 of up to 2: \`${published?.record}\`.`);
    expect(owned.summary).toContain(`| \`traces\` | done | deleted 1 file, freed ${Buffer.byteLength(STATE[OLD] ?? "")} bytes |`);
    expect(await evidenceOf(owned)).toMatchObject({ group: "gardener", run_id: WORKFLOW_RUN, startup: "ready", shutdown: "stopped", exit_code: 0, error_code: null });
  }, OWNER_TIMEOUT_MS);

  test("on a prepared runner, the one commit also holds the opening fingerprint and the task's reading of the wake's day", async () => {
    const world = held.get();
    const shard = world.shard();
    await writeMachineConfig(shard.checkout);

    const owned = await runOwner(world, shard, { env: { IDHAZH_MACHINE_APIS_READY: "true" } });

    expect(owned.exitCode).toBe(0);
    expect(marksOf(owned.lines)).toEqual([
      "::group::traces (retention)", "gardener_task_planned", "gardener_window_chosen", "gardener_task_finished", "::endgroup::", "gardener_shard_published",
    ]);
    const committed = world.world.git(shard.origin, "show", "--name-only", "--format=", "main").trim().split("\n");
    expect(committed).toHaveLength(4);
    expect(committed.filter(path => path.startsWith("state/raw/host-fingerprint/2026/09/27/"))).toHaveLength(1);
    expect(committed.filter(path => path.startsWith("state/raw/task-performance/2026/09/27/"))).toHaveLength(1);
  }, OWNER_TIMEOUT_MS);
});

describe("a shard main moved past", () => {
  const held = worldOf(GARDEN);

  test("lands nothing, warns beside its last event, says so on its summary page, and exits 0", async () => {
    const world = held.get();
    const shard = world.shard();
    const mover = world.world.advance(shard, { write: { [OLD]: '{"changed":"by another writer"}\n' } }, "another writer rewrote the old trace");

    const owned = await runOwner(world, shard);

    expect(owned.exitCode).toBe(0);
    expect(world.world.tip(shard)).toBe(mover);
    expect(marksOf(owned.lines).slice(-2)).toEqual(["gardener_shard_published", expect.stringMatching(/^::warning title=shard 0::stale - main changed state\/traces\/.* after the commit this shard ran on/)]);
    expect(owned.summary).toContain(`Nothing landed, not even the record (stale): main changed \`${OLD}\` after the commit the shard ran on.`);
    expect(owned.summary?.split("\n")[0]).toBe("### No task failed (exit 0)");
    expect(world.world.onOrigin(shard, OLD)).toBe('{"changed":"by another writer"}\n');
  }, OWNER_TIMEOUT_MS);
});

describe("a shard main refuses", () => {
  const held = worldOf(GARDEN);

  test("exits 3 with the push refused on every try, and says so on its summary page", async () => {
    const world = held.get();
    const shard = world.shard();
    world.world.hook(shard, "pre-receive", "exit 1");
    const before = world.world.tip(shard);

    const owned = await runOwner(world, shard);

    expect(owned.exitCode).toBe(3);
    expect(world.world.tip(shard)).toBe(before);
    expect(marksOf(owned.lines).at(-1)).toBe("gardener_shard_published");
    expect(owned.summary?.split("\n")[0]).toBe("### Every push failed, and main refused the last one (exit 3)");
    expect(owned.summary).toContain("Nothing landed (refused): main did not change during try 2 of 2");
    expect((await eventsOf(owned.lines)).at(-1)).toMatchObject({ type: "gardener_shard_published", data: { severity: "error", landing: "refused", exit_code: 3 } });
  }, OWNER_TIMEOUT_MS);
});

describe("a shard a check refuses", () => {
  const held = worldOf(GARDEN);
  const pausedRegistry = async (shard: LandingShard): Promise<string> => {
    const registry = JSON.parse(await readFile(join(shard.checkout, "config", "ledgers.json"), "utf8")) as { families: { lifecycle_status: string; ledgers: { name: string }[] }[] };
    for (const family of registry.families) if (family.ledgers.some(ledger => ledger.name === "gardener")) family.lifecycle_status = "paused";
    return JSON.stringify(registry);
  };

  test("exits 2 with the check's closed id as its last line, after its task ran, and lands nothing", async () => {
    const world = held.get();
    const shard = world.shard();
    await world.world.plant(shard, { "config/ledgers.json": await pausedRegistry(shard) });
    const before = world.world.tip(shard);

    const owned = await runOwner(world, shard);

    expect(owned.exitCode).toBe(2);
    expect(lastLine(owned)).toBe("CHECK_REFUSED record-not-filed - -");
    expect(world.world.tip(shard)).toBe(before);
    expect(world.world.onOrigin(shard, OLD)).toBe('{"old":"trace"}\n');
    expect(marksOf(owned.lines)).toContain("gardener_shard_published");
    expect(owned.summary?.split("\n")[0]).toBe("### A gardener check refused the shard, and a person fixes the cause (exit 2)");
  }, OWNER_TIMEOUT_MS);
});

describe("a config the shard cannot read", () => {
  const held = worldOf(GARDEN);

  test("is refused before any task runs: exit 2, the file and the rule as the last line, no event and no summary page", async () => {
    const world = held.get();
    const shard = world.shard();
    await world.world.plant(shard, { "config/push-retry.json": "{" });

    const owned = await runOwner(world, shard);

    expect(owned.exitCode).toBe(2);
    expect(lastLine(owned)).toBe("CONFIG_REFUSED config/push-retry.json not-json");
    expect(marksOf(owned.lines)).toEqual([UNPREPARED_WARNING]);
    expect(owned.summary).toBeNull();
    expect(world.world.onOrigin(shard, OLD)).toBe('{"old":"trace"}\n');
    expect(await Bun.file(join(shard.checkout, ...OLD.split("/"))).exists()).toBe(true);
  }, OWNER_TIMEOUT_MS);

  test("a time budget that is not below the owner's wait is refused as the Gardener config before any task runs: exit 2, one closed word, no event and no summary page", async () => {
    const world = held.get();
    const shard = world.shard();

    // The committed budget is twelve minutes; a wait of ten would stop a shard that still had time.
    const owned = await runOwner(world, shard, { config: settings => ({ ...settings, shard_timeout_ms: 10 * 60_000 }) });

    expect(owned.exitCode).toBe(2);
    expect(lastLine(owned)).toBe("CONFIG_REFUSED config/gardener/config/idhazh_gardener.json shard-budget-past-owner-timeout");
    expect(marksOf(owned.lines)).toEqual([UNPREPARED_WARNING]);
    expect(owned.summary).toBeNull();
    expect(world.world.onOrigin(shard, OLD)).toBe('{"old":"trace"}\n');
    expect(await Bun.file(join(shard.checkout, ...OLD.split("/"))).exists()).toBe(true);
  }, OWNER_TIMEOUT_MS);

  test("a shard the plan does not have, or a dispatch that forces a telemetry proof, is refused as INPUT with exit 2 and nothing run", async () => {
    const world = held.get();
    const shard = world.shard();
    await world.world.plant(shard, { "event.json": JSON.stringify({ inputs: { telemetry_proof: "true", force: "true" } }) });

    const beyond = await runOwner(world, shard, { env: { SHARD: "5" } });
    const forced = await runOwner(world, shard, { env: { GITHUB_EVENT_NAME: "workflow_dispatch", GITHUB_EVENT_PATH: join(shard.checkout, "event.json") } });

    for (const owned of [beyond, forced]) {
      expect(owned.exitCode).toBe(2);
      expect(lastLine(owned)).toBe("INPUT");
      expect(marksOf(owned.lines)).toEqual([UNPREPARED_WARNING]);
      expect(owned.summary).toBeNull();
    }
    expect(world.world.onOrigin(shard, OLD)).toBe('{"old":"trace"}\n');
  }, OWNER_TIMEOUT_MS);

  test.each([
    ["another job", { GITHUB_JOB: "plan" }],
    ["a wake id that is another run's", { RUN_ID: "2026-09-27-1" }],
    ["no revision", { GITHUB_SHA: "" }],
  ])("%s is refused as INPUT before any child is started", async (_name, env) => {
    const world = held.get();
    const shard = world.shard();

    const owned = await runOwner(world, shard, { env });

    expect(owned.exitCode).toBe(2);
    expect(lastLine(owned)).toBe("INPUT");
    expect(owned.stdout).toBe("");
    expect(await Bun.file(join(shard.checkout, EVIDENCE, serverEvidenceFilename("gardener"))).exists()).toBe(false);
  }, OWNER_TIMEOUT_MS);
});

describe("a shard that outlives its time", () => {
  const held = worldOf(GARDEN);

  test("has its child closed and ends with SHARD_TIMED_OUT and exit 2, and no summary page", async () => {
    const world = held.get();
    const shard = world.shard();

    const owned = await runOwner(world, shard, { config: settings => ({ ...settings, shard_timeout_ms: 1 }) });

    expect(owned.exitCode).toBe(2);
    expect(lastLine(owned)).toBe("SHARD_TIMED_OUT");
    expect(owned.summary).toBeNull();
    expect(await evidenceOf(owned)).toMatchObject({ shutdown: "stopped", error_code: "SHARD_TIMED_OUT" });
  }, OWNER_TIMEOUT_MS);
});

describe("a shard whose task fails", () => {
  const SPACED = traceFile(dayBack(13), "work 00");
  const held = worldOf({ ...GARDEN, state: { ...STATE, [SPACED]: '{"spaced":"trace"}\n' } });

  test("a task a code defect stopped is told by an error beside its group and by its summary row, the record still lands, and it exits 1 with no closing line", async () => {
    const world = held.get();
    const shard = world.shard();

    const owned = await runOwner(world, shard);

    expect(owned.exitCode).toBe(1);
    expect(marksOf(owned.lines)).toEqual([
      UNPREPARED_WARNING, "::group::traces (retention)", "gardener_task_planned", "gardener_window_chosen", "gardener_task_finished", "::endgroup::",
      expect.stringMatching(/^::error title=traces::raised \(TaskInputError at src\/read-member-id\.ts:\d+\): a code defect stopped it, and the log names the error$/),
      "gardener_shard_published",
    ]);
    const published = (await eventsOf(owned.lines)).at(-1);
    expect(published).toMatchObject({ type: "gardener_shard_published", data: { severity: "error", failed_tasks: ["traces"], landing: "landed", exit_code: 1 } });
    expect(world.world.onOrigin(shard, published?.type === "gardener_shard_published" ? published.data.record ?? "" : "")).not.toBeNull();
    expect(owned.summary?.split("\n")[0]).toBe("### A task or the shard itself failed, and a person reads why; a code defect stopped `traces` (exit 1)");
    expect(owned.summary).toContain("| `traces` | **failed** (raised) | stopped by `TaskInputError` at `src/read-member-id.ts:");
    // The path the failing task choked on is fetched text: no line the owner printed and no line of its page repeats it.
    expect(`${owned.stderr}${owned.summary}`).not.toContain("work 00");
  }, LANDING_TIMEOUT_MS * 2);
});
