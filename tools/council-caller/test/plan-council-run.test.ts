/** Exercise the local planner against the unchanged UTC selection and verifier. */
import { expect, test } from "bun:test";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { COUNCIL_OBSERVED_SELECTION_VERSION, CouncilSelectionSchema } from "@idhazh/common-contracts";
import { GUARDRAILS_JUDGE_ID } from "@idhazh/model-guardrails/prepared-contracts";
import { SIMILARITY_JUDGE_ID } from "@idhazh/content-similarity-judge/contracts";
import { COUNCIL_DIRECTORY, councilShardSlots } from "@idhazh/serve-pipeline-apis/council-files";
import { identifyCouncilRun } from "../src/council-invocation";
import { collectOnSeparateOrigin } from "./collect-on-separate-origin";
import { DAY, localCouncil, oracleArchive, output, planRecordedCouncil, prepareOracle, RUN } from "./prepare-council-oracle";

test("scheduled catch-up and explicit selections name only the admitted dates and judges", async () => {
  const archive = await oracleArchive();
  try {
    const oracle = await prepareOracle({ ...archive, mode: "active", measurePreparation: process.platform === "linux" });
    const { root, sha } = oracle;
    const env = { ...oracle.reportEnv(), COUNCIL_EVENT_FILE: undefined };
    const anchor = "2026-12-06";
    expect(identifyCouncilRun("1000", Date.parse(`${anchor}T00:00:00Z`))).toBe(`${anchor}-1000`);
    const scheduled = (await planRecordedCouncil(root, { ...env, EVENT_NAME: "schedule" }, { tonight: anchor })).stdout;
    const selected = CouncilSelectionSchema.parse(JSON.parse(output(scheduled, "selection")));
    expect(selected).toMatchObject({ run_id: RUN, attempt: 1, git_sha: sha, anchor_date: anchor, mode: "scheduled" });
    expect(selected.judges.find(judge => judge.tenant === GUARDRAILS_JUDGE_ID)?.dates).toEqual([DAY]);
    expect(selected.judges.find(judge => judge.tenant === SIMILARITY_JUDGE_ID)?.dates).toEqual([anchor, DAY]);
    expect(selected.window).toEqual([anchor, "2026-11-29", "2026-11-30", "2026-12-01",
      "2026-12-02", "2026-12-03", "2026-12-04", DAY]);
    const manual = { ...env, EVENT_NAME: "workflow_dispatch", DISPATCH_DATE: DAY };
    const both = JSON.stringify([GUARDRAILS_JUDGE_ID, SIMILARITY_JUDGE_ID]);
    const picked = (await planRecordedCouncil(root, { ...manual, DISPATCH_JUDGES: both })).stdout;
    const explicit = CouncilSelectionSchema.parse(JSON.parse(output(picked, "selection")));
    expect(explicit).toMatchObject({ run_id: RUN, attempt: 1, git_sha: sha, mode: "manual", anchor_date: DAY, window: [DAY] });
    expect(explicit.judges.map(({ tenant, dates }) => [tenant, dates])).toEqual([
      [GUARDRAILS_JUDGE_ID, [DAY]], [SIMILARITY_JUDGE_ID, [DAY]],
    ]);
    for (const refused of [undefined, "[]", '["not-registered"]', JSON.stringify([GUARDRAILS_JUDGE_ID, GUARDRAILS_JUDGE_ID])]) {
      expect((await planRecordedCouncil(root, { ...manual, DISPATCH_JUDGES: refused }, { expected: 2 })).stdout).toHaveLength(0);
    }
    expect((await planRecordedCouncil(root, { ...manual, DISPATCH_JUDGES: both, DISPATCH_DATE: "2026-02-30" }, { expected: 2 })).stdout).toHaveLength(0);

    const similarity = join(root, "config", "judges", `${SIMILARITY_JUDGE_ID}.json`);
    const similarityBefore = JSON.parse(await readFile(similarity, "utf8"));
    const guardrails = JSON.parse(await readFile(join(root, "config", "judges", `${GUARDRAILS_JUDGE_ID}.json`), "utf8"));
    await writeFile(similarity, JSON.stringify({ ...similarityBefore, models_file: guardrails.models_file }));
    const observed: string[] = [];
    const paired = CouncilSelectionSchema.parse(JSON.parse(output((await planRecordedCouncil(
      root, { ...manual, DISPATCH_JUDGES: both }, { onRead: file => observed.push(file) },
    )).stdout, "selection")));
    expect(observed).toHaveLength(1);
    if (paired.version !== COUNCIL_OBSERVED_SELECTION_VERSION) throw new Error("Missing observed selection");
    const [first, second] = paired.judges;
    expect(first?.model?.model_observation).toMatchObject({ models_file: guardrails.models_file });
    expect(second?.model?.model_observation).toEqual(first?.model?.model_observation);
    expect(second?.model?.server_overrides).toEqual(similarityBefore.server_overrides);

    await writeFile(similarity, JSON.stringify({ lifecycle_status: "retired", runs_model: true, models_file: "../not-allowed" }));
    expect((await planRecordedCouncil(root, { ...manual, DISPATCH_JUDGES: both }, { expected: 2 })).stdout).toHaveLength(0);
    const guardOnly = JSON.stringify([GUARDRAILS_JUDGE_ID]);
    const single = (await planRecordedCouncil(root, { ...manual, DISPATCH_JUDGES: guardOnly })).stdout;
    const selection = output(single, "selection");
    expect(CouncilSelectionSchema.parse(JSON.parse(selection)).judges.map(({ tenant }) => tenant)).toEqual([GUARDRAILS_JUDGE_ID]);
    expect(localCouncil(root, { ...env, COUNCIL_SELECTION: selection }, "matrix").stdout.toString()).toContain("matrix=[]\n");
    expect(localCouncil(root, { ...env, COUNCIL_SELECTION: selection, GITHUB_RUN_ATTEMPT: "2" }, "matrix", [], 2).stdout).toHaveLength(0);

    const roster = join(root, "config", "llm_council.json");
    const raw = JSON.parse(await readFile(roster, "utf8"));
    await writeFile(roster, JSON.stringify({ ...raw, judge_names: [] }));
    const empty = (await planRecordedCouncil(root, { ...env, EVENT_NAME: "schedule" }, { tonight: anchor })).stdout;
    expect(CouncilSelectionSchema.parse(JSON.parse(output(empty, "selection"))).judges).toEqual([]);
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
    if (selection.version !== COUNCIL_OBSERVED_SELECTION_VERSION) throw new Error("Expected an observed selection");
    selection.judges[0]!.model!.model_observation!.files[0].content_id.digest = "e".repeat(64);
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
