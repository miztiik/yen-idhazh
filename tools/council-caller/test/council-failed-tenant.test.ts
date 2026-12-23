/** A tenant that cannot do its work degrades only itself; the other tenant still prepares, judges and publishes. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CanaryVerdictRowContract, CouncilRunRecordContract, CouncilSelectionSchema } from "@idhazh/common-contracts";
import { SIMILARITY_JUDGE_ID } from "@idhazh/content-similarity-judge/contracts";
import { GUARDRAILS_JUDGE_ID } from "@idhazh/model-guardrails/prepared-contracts";
import { COUNCIL_DIRECTORY } from "@idhazh/serve-pipeline-apis/council-files";
import { containTenantFailure } from "../src/contain-tenant-failure";
import { readPreparation } from "../src/council-preparation-files";
import { closeCouncilTenant } from "../src/prepare-council-work";
import { readCouncilEvents } from "../src/read-council-report-events";
import type { CouncilEvents } from "../src/write-council-events";
import { writeCouncilReport } from "../src/write-council-report";
import { collectOnSeparateOrigin, readLandedLedger } from "./collect-on-separate-origin";
import { judgeWithRecordedReplies } from "./judge-with-recorded-replies";
import { command, DAY, oracleArchive, prepareOracle, ROOT, RUN } from "./prepare-council-oracle";

let directory: Awaited<ReturnType<typeof oracleArchive>>;
beforeAll(async () => { directory = await oracleArchive(); });
afterAll(async () => { if (directory !== undefined) await rm(directory.scratch, { recursive: true }); });

type Oracle = Awaited<ReturnType<typeof prepareOracle>>;
const PLANNER = `${COUNCIL_DIRECTORY}/incoming/council-selection-${DAY}`;

async function filedPreparation(oracle: Oracle, tenant: string) {
  const { run_id, attempt, git_sha } = oracle.cellFor();
  const cell = { run_id, attempt, git_sha, date: DAY, judge_id: tenant, shard: 0, shards: 1 };
  return (await readPreparation(oracle.root, PLANNER, cell, false))?.receipt;
}

async function plannerEvents(oracle: Oracle) {
  const file = join(oracle.root, COUNCIL_DIRECTORY, "outgoing", "planner", "events", "planner.jsonl");
  return readCouncilEvents(await readFile(file), RUN);
}

const selectedTenants = (oracle: Oracle) =>
  CouncilSelectionSchema.parse(JSON.parse(oracle.reportEnv().COUNCIL_SELECTION!)).judges
    .map(({ tenant, dates }) => [tenant, dates]);

test("a tenant that cannot choose dates is filed failed while the other tenant judges and publishes", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "split", failure: "selection", reporting: true });
  const { root } = oracle;
  expect(selectedTenants(oracle)).toEqual([[GUARDRAILS_JUDGE_ID, [DAY]], [SIMILARITY_JUDGE_ID, [DAY]]]);
  expect(await filedPreparation(oracle, SIMILARITY_JUDGE_ID)).toMatchObject({ state: "failed", shards: 0, error: expect.any(String) });
  expect(await filedPreparation(oracle, GUARDRAILS_JUDGE_ID)).toMatchObject({ state: "ready" });
  const units = (await plannerEvents(oracle)).filter(event => event.event === "unit-finished");
  expect(units.map(({ judge_id, outcome }) => [judge_id, outcome]).sort())
    .toEqual([[SIMILARITY_JUDGE_ID, "failed"], [GUARDRAILS_JUDGE_ID, "completed"]]);
  expect(JSON.parse(oracle.matrix).map((cell: { tenant: string }) => cell.tenant)).toEqual([GUARDRAILS_JUDGE_ID]);

  expect(await judgeWithRecordedReplies(oracle)).toBe(0);
  await oracle.stageWorker();
  const summary = join(root, "failed-tenant.md");
  const env = { ...oracle.reportEnv(1, "success", "failure"), GITHUB_STEP_SUMMARY: summary };
  const collected = await collectOnSeparateOrigin({ root, env, expected: 1 });
  expect(collected.events.find(event => event.event === "night-published")).toMatchObject({
    landing: "landed", pushes: 1, code: 1,
  });
  expect(collected.events).toContainEqual(expect.objectContaining({
    event: "diagnostic", judge_id: SIMILARITY_JUDGE_ID, error: "CouncilPreparationFailed",
  }));
  const verdicts = await readLandedLedger(collected, {
    name: "canary-verdicts", family: "model-guardrails", grain: "raw-and-compact",
    prefix: ["model-guardrails", "canary-verdicts"], lifecycle_status: "active",
  }, DAY, CanaryVerdictRowContract);
  expect(verdicts.rows.length).toBeGreaterThan(0);
  const records = (await readLandedLedger(collected, {
    name: "council-run-records", family: "council-run-records", grain: "raw-and-compact",
    prefix: ["council-run-records"], lifecycle_status: "active",
  }, DAY, CouncilRunRecordContract)).rows.map(({ row }) => row);
  expect(records).toContainEqual(expect.objectContaining({
    judge_id: SIMILARITY_JUDGE_ID, evaluation_step: "select_judge_work", outcome: "failed", fault: "raised",
  }));
  expect(records).toContainEqual(expect.objectContaining({
    judge_id: GUARDRAILS_JUDGE_ID, evaluation_step: "combine_judge_results", outcome: "completed", fault: null,
  }));
  expect(records.filter(row => row.judge_id === SIMILARITY_JUDGE_ID)).toHaveLength(1);

  const logs = await writeCouncilReport(root, env);
  const text = await readFile(summary, "utf8");
  expect(text).toContain("Council night: exit 1 `failed`");
  expect(text).not.toContain("Invalid planning report");
  expect(logs).toContain(`::error title=${SIMILARITY_JUDGE_ID}::${DAY} prepare: failed`);
  expect(logs.filter(line => line.startsWith("::error"))).toEqual([`::error title=${SIMILARITY_JUDGE_ID}::${DAY} prepare: failed`]);

  // The cold-runtime check refuses a judge that cannot select work; it does not inherit the night's tolerance.
  const check = join(ROOT, "tools", "council-caller", "src", "check-council-runtime.ts");
  expect(command(root, { ...process.env }, ["bun", "run", "--no-install", check], 1).stderr)
    .toContain("A registered Council judge cannot select work");
  await writeFile(join(root, "config", "cluster-stories", "settings.json"),
    await readFile(join(ROOT, "config", "cluster-stories", "settings.json")));
  expect(command(root, { ...process.env }, ["bun", "run", "--no-install", check]).stdout.toString()).toBe("Council runtime ready\n");
}, 900_000);

test("a tenant that cannot be loaded is filed failed the same way and the other tenant is still dispatched", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "split", failure: "load" });
  expect(selectedTenants(oracle)).toEqual([[GUARDRAILS_JUDGE_ID, [DAY]], [SIMILARITY_JUDGE_ID, [DAY]]]);
  expect(await filedPreparation(oracle, SIMILARITY_JUDGE_ID)).toMatchObject({ state: "failed", shards: 0, error: expect.any(String) });
  expect(await filedPreparation(oracle, GUARDRAILS_JUDGE_ID)).toMatchObject({ state: "ready" });
  const units = (await plannerEvents(oracle)).filter(event => event.event === "unit-finished");
  expect(units.filter(event => event.judge_id === SIMILARITY_JUDGE_ID)).toHaveLength(1);
  expect(JSON.parse(oracle.matrix).map((cell: { tenant: string }) => cell.tenant)).toEqual([GUARDRAILS_JUDGE_ID]);
}, 600_000);

test("a missing observation keeps a named model out of the matrix without blocking a ready tenant", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "split", failure: "observation" });
  const selection = CouncilSelectionSchema.parse(JSON.parse(oracle.reportEnv().COUNCIL_SELECTION!));
  expect(selection.judges.find(judge => judge.tenant === SIMILARITY_JUDGE_ID)?.model).toMatchObject({
    models_file: expect.stringMatching(/^models\//u), model_observation: null,
  });
  expect(await filedPreparation(oracle, SIMILARITY_JUDGE_ID)).toMatchObject({ state: "failed" });
  expect(JSON.parse(oracle.matrix).map((cell: { tenant: string }) => cell.tenant)).toEqual([GUARDRAILS_JUDGE_ID]);
});

test("a failure whose own cleanup also failed cannot be confined to its tenant", () => {
  expect(containTenantFailure(new Error("plain"))).toBe("Error");
  expect(containTenantFailure(new DOMException("timed out", "TimeoutError"))).toBe("DOMException");
  expect(containTenantFailure(new Error("task failed", { cause: new Error("shutdown exceeded its bound") }))).toBe("Error");
  const unreaped = new AggregateError([new Error("shutdown"), new Error("not reaped")], "child could not be reaped");
  expect(() => containTenantFailure(unreaped)).toThrow(unreaped);
  const wrapped = new Error("task failed", { cause: unreaped });
  expect(() => containTenantFailure(wrapped)).toThrow(wrapped);
  const first = new Error("first");
  const second = new Error("second", { cause: first });
  Object.assign(first, { cause: second });
  expect(containTenantFailure(first)).toBe("Error");
});

test("a failed cleanup is filed against its tenant unless it left a child running or the run was cancelled", async () => {
  const events: unknown[] = [];
  const emit: CouncilEvents = async event => { events.push(event); };
  const tenant = (closePreparation?: () => Promise<void>) => ({
    name: SIMILARITY_JUDGE_ID, worker: "similarity-api" as const, width: 1, paths: [],
    schedule: async () => [], prepare: async () => ({ ready: false, files: [] }),
    ...(closePreparation === undefined ? {} : { closePreparation }),
  });
  const live = new AbortController().signal;
  expect(await closeCouncilTenant(tenant(), live, emit)).toBe(false);
  expect(await closeCouncilTenant(tenant(async () => {}), live, emit)).toBe(false);
  expect(events).toEqual([]);

  const reaped = async () => { throw new Error("task failed", { cause: new Error("shutdown exceeded its bound") }); };
  expect(await closeCouncilTenant(tenant(reaped), live, emit)).toBe(true);
  expect(events).toEqual([{ event: "diagnostic", kind: "exception", judge_id: SIMILARITY_JUDGE_ID, error: "Error" }]);

  const unreaped = new AggregateError([new Error("shutdown"), new Error("not reaped")], "child could not be reaped");
  await expect(closeCouncilTenant(tenant(async () => { throw unreaped; }), live, emit)).rejects.toBe(unreaped);
  const cancelled = new AbortController();
  cancelled.abort(new Error("cancelled"));
  await expect(closeCouncilTenant(tenant(reaped), cancelled.signal, emit)).rejects.toThrow("cancelled");
  expect(events).toHaveLength(1);
  expect(await closeCouncilTenant({
    name: SIMILARITY_JUDGE_ID, worker: "similarity-api", width: 1, paths: [], failure: "Error",
  }, live, emit)).toBe(false);
});
