/** Exercise the local planner against the unchanged UTC selection and verifier. */
import { expect, test } from "bun:test";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CouncilSelectionSchema } from "@idhazh/common-contracts";
import { GUARDRAILS_JUDGE_ID } from "@idhazh/model-guardrails/prepared-contracts";
import { SIMILARITY_JUDGE_ID } from "@idhazh/content-similarity-judge/contracts";
import { COUNCIL_DIRECTORY, councilShardSlots } from "@idhazh/serve-pipeline-apis/council-files";
import { identifyCouncilRun } from "../src/council-invocation";
import { collectOnSeparateOrigin } from "./collect-on-separate-origin";
import { command, DAY, localCouncil, oracleArchive, prepareOracle, pythonOutput, RUN } from "./prepare-council-oracle";

const output = (bytes: Buffer, key: string) => {
  const line = bytes.toString().split("\n").find(value => value.startsWith(`${key}=`));
  if (line === undefined) throw new Error(`No ${key} in planner output`);
  return line.slice(key.length + 1);
};

test("scheduled catch-up and explicit selections match the native planner without granting other work", async () => {
  const archive = await oracleArchive();
  try {
    const oracle = await prepareOracle({ ...archive, mode: "active", measurePreparation: process.platform === "linux" });
    const { root, sha } = oracle;
    const env = { ...oracle.reportEnv(), COUNCIL_EVENT_FILE: undefined };
    const anchor = "2026-12-06";
    expect(identifyCouncilRun("1000", Date.parse(`${anchor}T00:00:00Z`))).toBe(`${anchor}-1000`);
    const scheduled = localCouncil(root, { ...env, EVENT_NAME: "schedule" }, "night-plan", ["--tonight", anchor]).stdout;
    const oraclePlan = (mode: string, args: string[]) => pythonOutput(command(root, env, [
      "python", "-m", "idhazh.council.night_plan", "--run-id", RUN, "--commit", sha,
      "--mode", mode, ...args,
    ]).stdout);
    expect(scheduled).toEqual(oraclePlan("scheduled", ["--tonight", anchor]));
    const selected = CouncilSelectionSchema.parse(JSON.parse(output(scheduled, "selection")));
    expect(selected.judges.find(judge => judge.tenant === GUARDRAILS_JUDGE_ID)?.dates).toEqual([DAY]);
    expect(selected.judges.find(judge => judge.tenant === SIMILARITY_JUDGE_ID)?.dates).toEqual([anchor, DAY]);
    expect(selected.window).toEqual([anchor, "2026-11-29", "2026-11-30", "2026-12-01",
      "2026-12-02", "2026-12-03", "2026-12-04", DAY]);
    const manual = { ...env, EVENT_NAME: "workflow_dispatch", DISPATCH_DATE: DAY };
    const both = JSON.stringify([GUARDRAILS_JUDGE_ID, SIMILARITY_JUDGE_ID]);
    expect(localCouncil(root, { ...manual, DISPATCH_JUDGES: both }, "night-plan").stdout)
      .toEqual(oraclePlan("manual", ["--dispatched", DAY, "--judges", both]));
    for (const refused of [undefined, "[]", '["not-registered"]', JSON.stringify([GUARDRAILS_JUDGE_ID, GUARDRAILS_JUDGE_ID])]) {
      expect(localCouncil(root, { ...manual, DISPATCH_JUDGES: refused }, "night-plan", [], 2).stdout).toHaveLength(0);
    }
    expect(localCouncil(root, { ...manual, DISPATCH_JUDGES: both, DISPATCH_DATE: "2026-02-30" }, "night-plan", [], 2).stdout).toHaveLength(0);

    const similarity = join(root, "config", "judges", `${SIMILARITY_JUDGE_ID}.json`);
    await writeFile(similarity, JSON.stringify({ lifecycle_status: "retired", runs_model: true, models_file: "../not-allowed" }));
    expect(localCouncil(root, { ...manual, DISPATCH_JUDGES: both }, "night-plan", [], 2).stdout).toHaveLength(0);
    const guardOnly = JSON.stringify([GUARDRAILS_JUDGE_ID]);
    const single = localCouncil(root, { ...manual, DISPATCH_JUDGES: guardOnly }, "night-plan").stdout;
    expect(single).toEqual(oraclePlan("manual", ["--dispatched", DAY, "--judges", guardOnly]));
    const selection = output(single, "selection");
    expect(localCouncil(root, { ...env, COUNCIL_SELECTION: selection }, "matrix").stdout.toString()).toContain("matrix=[]\n");
    expect(localCouncil(root, { ...env, COUNCIL_SELECTION: selection, GITHUB_RUN_ATTEMPT: "2" }, "matrix", [], 2).stdout).toHaveLength(0);

    const roster = join(root, "config", "llm_council.json");
    const raw = JSON.parse(await readFile(roster, "utf8"));
    await writeFile(roster, JSON.stringify({ ...raw, judge_names: [] }));
    const empty = localCouncil(root, { ...env, EVENT_NAME: "schedule" }, "night-plan", ["--tonight", anchor]).stdout;
    expect(empty).toEqual(oraclePlan("scheduled", ["--tonight", anchor]));
    const emptyEnv = { ...env, COUNCIL_SELECTION: output(empty, "selection") };
    expect(localCouncil(root, emptyEnv, "prepare").stdout.toString()).toBe("preparation_finished=true\n");
    expect(localCouncil(root, emptyEnv, "matrix").stdout.toString()).toBe("matrix=[]\nmax_parallel=1\ndates=[]\ncommitted_paths=\n");
    const noWork = await collectOnSeparateOrigin({
      root, env: { ...emptyEnv, COUNCIL_MATRIX: "[]", COUNCIL_PLANNED_DATE: anchor, COUNCIL_UNITS_RESULT: "skipped" }, expected: 0,
    });
    expect(noWork.revision).toBe(sha);
    expect(noWork.paths).toEqual([]);
    expect(noWork.events.find(event => event.event === "night-published")).toMatchObject({
      landing: "no-changes", code: 0, writes: 0, pushes: 0,
    });
  } finally {
    await rm(archive.scratch, { recursive: true });
  }
}, 180_000);

test("the shard importer cannot authorize another attempt, revision, owner, or model pin", async () => {
  const archive = await oracleArchive();
  try {
    const oracle = await prepareOracle({ ...archive, mode: "active" });
    const cell = oracle.cellFor(), env = oracle.workerEnv(cell);
    const { invocation, receipt } = councilShardSlots(cell, false);
    const root = oracle.root;
    const planner = join(root, COUNCIL_DIRECTORY, "incoming", `council-selection-${DAY}`);
    const original = join(planner, invocation, receipt);
    const bytes = await readFile(original);
    const document = JSON.parse(bytes.toString());
    for (const change of [
      { attempt: cell.attempt + 1 }, { git_sha: "e".repeat(40) }, { judge_id: SIMILARITY_JUDGE_ID },
      { files: [{ ...document.files[0], path: `${DAY}/selection/${SIMILARITY_JUDGE_ID}/foreign.csv` }] },
      { files: [{ ...document.files[0], sha256: "e".repeat(64) }] },
    ]) {
      await writeFile(original, JSON.stringify({ ...document, ...change }));
      expect(localCouncil(root, env, "verify-work", [], 2).stdout).toHaveLength(0);
      expect(await Bun.file(join(root, COUNCIL_DIRECTORY, invocation, receipt)).exists()).toBe(false);
    }
    await writeFile(original, bytes);
    const selection = CouncilSelectionSchema.parse(JSON.parse(env.COUNCIL_SELECTION!));
    Object.assign(selection.judges[0]!.model!, { weights_sha256: "e".repeat(64) });
    expect(localCouncil(root, { ...env, COUNCIL_SELECTION: JSON.stringify(selection) }, "verify-work", [], 2).stdout).toHaveLength(0);
    expect(oracle.verify().stdout.toString()).toMatch(/^models_file=models\/[a-z0-9.-]+\.json\n$/);

    const flat = join(root, COUNCIL_DIRECTORY, "incoming", invocation, receipt);
    const cleanEnv = { ...env, COUNCIL_EVENT_FILE: undefined };
    await mkdir(dirname(flat), { recursive: true });
    await writeFile(flat, bytes);
    expect(localCouncil(root, cleanEnv, "verify-work", [], 2).stdout).toHaveLength(0);
    await rm(flat);
    await rename(planner, join(archive.scratch, "detached-planner"));
    expect(await readFile(join(root, COUNCIL_DIRECTORY, invocation, receipt))).toEqual(bytes);
    expect(localCouncil(root, cleanEnv, "verify-work", [], 2).stdout).toHaveLength(0);
  } finally {
    await rm(archive.scratch, { recursive: true });
  }
}, 180_000);
