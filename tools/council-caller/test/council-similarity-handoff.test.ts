/** Preserve prepared-draw integrity through the Council worker boundary. */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { cp, mkdir, rm, readFile, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  listPlantedTreeCases, TopicMetricsRowContract, TopicTreeCasesRowContract, TopicTreeVerdictsRowContract,
} from "@idhazh/common-contracts";
import { SimilarityCanariesSchema } from "@idhazh/common-contracts/similarity-judge/canaries";
import { SIMILARITY_JUDGE_ID } from "@idhazh/content-similarity-judge/contracts";
import { readPreparedPairs } from "@idhazh/content-similarity-judge/prepared";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { GenerateModelCompletionResponseSchema } from "@idhazh/llama-serving/contracts";
import { COUNCIL_DIRECTORY, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { findCouncilIntegrityRefusal } from "../src/council-integrity-veto";
import { readPreparation } from "../src/council-preparation-files";
import { readCouncilEvents } from "../src/read-council-report-events";
import { runCouncilShard } from "../src/run-council-shard";
import { bindRecordedCouncilServing, withRecordedCouncilServing } from "./bind-recorded-council-serving";
import { collectOnSeparateOrigin, readLandedLedger } from "./collect-on-separate-origin";
import { DAY, localCouncil, oracleArchive, output, planRecordedCouncil, prepareOracle, ROOT, RUN } from "./prepare-council-oracle";
import { GUARDRAILS_JUDGE_ID } from "@idhazh/model-guardrails/prepared-contracts";
import { ownedSimilarityArchive, prepareSimilarityOracle } from "./prepare-similarity-oracle";
import { withMachineOracle } from "./prepare-council-machine-oracle";

test("a failed helper shutdown after the draw is filed against Similarity and the next tenant is still prepared", async () => {
  const directory = await ownedSimilarityArchive();
  try {
    const oracle = await prepareSimilarityOracle({
      directory, nativeOrigin: "http://127.0.0.1:9", brokenShutdown: true, sibling: true,
    });
    const { root, cell } = oracle;
    expect((await oracle.preparation()).receipt).toMatchObject({ state: "ready" });
    const events = readCouncilEvents(await readFile(
      join(root, COUNCIL_DIRECTORY, "outgoing", "planner", "events", "planner.jsonl")), RUN);
    const cleanup = events.findIndex(event => event.event === "diagnostic" && event.judge_id === SIMILARITY_JUDGE_ID);
    const sibling = events.findIndex(event => event.event === "unit-finished" && event.judge_id === GUARDRAILS_JUDGE_ID);
    expect(events[cleanup]).toMatchObject({ kind: "exception", error: "EncoderTaskError" });
    expect(sibling).toBeGreaterThan(cleanup);
    const guardrails = await readPreparation(root, `${COUNCIL_DIRECTORY}/incoming/council-selection-${DAY}`,
      { ...cell, judge_id: GUARDRAILS_JUDGE_ID, shards: 1 }, false);
    expect(guardrails?.receipt.state).toBe("no_work");
  } finally { await rm(directory.scratch, { recursive: true }); }
}, 180_000);

test("a refused encoder startup still finishes preparation and preserves a ready sibling", async () => {
  const archive = await oracleArchive();
  try {
    const oracle = await prepareOracle({ ...archive, mode: "active" });
    const { root } = oracle;
    await symlink(join(ROOT, "services"), join(root, "services"), process.platform === "win32" ? "junction" : "dir");
    const settings = await Bun.file(join(ROOT, "config", "text-encoder", "settings.json")).json();
    for (const file of ["config/text-encoder/settings.json", settings.default_preset_file]) {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await cp(join(ROOT, file), join(root, file));
    }
    const digest = join(root, "frontend", "public", "digest", ...DAY.split("-"), "digest.json");
    await mkdir(dirname(digest), { recursive: true });
    await writeFile(digest, JSON.stringify({ date: DAY, items: [] }));
    const env = { ...oracle.reportEnv(), COUNCIL_EVENT_FILE: undefined };
    const planned = await planRecordedCouncil(root, {
      ...env, EVENT_NAME: "workflow_dispatch", DISPATCH_DATE: DAY,
      DISPATCH_JUDGES: JSON.stringify([SIMILARITY_JUDGE_ID, GUARDRAILS_JUDGE_ID]),
    });
    const selected = { ...env, COUNCIL_SELECTION: output(planned.stdout, "selection"), IDHAZH_COUNCIL_ENCODER_READY: "true" };
    await rm(join(root, COUNCIL_DIRECTORY, "outgoing", "planner"), { recursive: true, force: true });
    const prepared = localCouncil(root, selected, "prepare", [], 1);
    expect(prepared.stderr).toContain("ASSETS_MISSING");
    expect(prepared.stdout.toString()).toBe("preparation_finished=true\n");
    const matrix = JSON.parse(output(localCouncil(root, selected, "matrix").stdout, "matrix"));
    expect(matrix.length).toBeGreaterThan(0);
    expect(new Set(matrix.map((cell: { tenant: string }) => cell.tenant))).toEqual(new Set([GUARDRAILS_JUDGE_ID]));
  } finally { await rm(archive.scratch, { recursive: true }); }
}, 180_000);

const DrawKeys = [
  "e3c22595c266411bc9068cd19d2f84af7b2d81b136df9836be2dc7be53378c3b",
  "7c90afd620c3ca069b51fb27b10b8476e94b15f9efbf9db1bf6b426f81801cf2",
  "b8887f778488754548550e617a5d88b4515d2521348a3e8754b77f4281bff1ec",
] as const;

test("a flat singleton planner download binds the original receipt without inference", async () => {
  const directory = await ownedSimilarityArchive();
  try {
    const oracle = await prepareSimilarityOracle({ directory, nativeOrigin: "http://127.0.0.1:9", flatPlanner: true });
    const { root, cell, slots } = oracle;
    const delivered = await readFile(join(root, COUNCIL_DIRECTORY, "incoming", slots.invocation, slots.receipt));
    expect(oracle.verify().stdout.toString()).toMatch(/^models_file=models\/[a-z0-9.-]+\.json\n$/);
    expect((await readPreparedPairs(root, cell, false)).receiptSha256).toBe(measureBytes(delivered).sha256);
  } finally { await rm(directory.scratch, { recursive: true }); }
}, 180_000);

test("the configured-width canonical draw deals by slice, not the CSV offset", async () => {
  const directory = await ownedSimilarityArchive();
  try {
    const oracle = await prepareSimilarityOracle({ directory, nativeOrigin: "http://127.0.0.1:9", configuredWidth: true });
    const prepared = await oracle.preparation();
    expect(prepared.draw.map(row => row.pair_key).sort()).toEqual([...DrawKeys].sort());
    const orderedSlices = [...prepared.draw].sort((a, b) => Number(a.slice_low) - Number(b.slice_low));
    const dealt = new Map(orderedSlices.map((row, index) => [row.pair_key, index % oracle.cell.shards]));
    expect(prepared.draw.map(row => Number(row.work_part_index))).toEqual(prepared.draw.map(row => dealt.get(row.pair_key)!));
    expect(prepared.draw.some((row, index) => Number(row.work_part_index) !== index % oracle.cell.shards)).toBe(true);
    expect(prepared.sampling).toMatchObject({ date: DAY, run_id: oracle.cell.run_id, attempt: 1, merge_floor: 0.85, lower_threshold: 0.7 });
    const histogram = prepared.pool.histogram as { counts: number[] };
    expect(histogram.counts.reduce((sum, count) => sum + count, 0)).toBe(DrawKeys.length);
    oracle.verify();
    for (let shard = 0; shard < oracle.cell.shards; shard++) {
      const accepted = await readPreparedPairs(oracle.root, { ...oracle.cell, shard }, false);
      expect(accepted.rows.map(row => row.pair_key)).toEqual(
        prepared.draw.filter(row => dealt.get(row.pair_key) === shard).map(row => row.pair_key),
      );
    }
    const { root, cell, slots } = oracle;
    const draw = join(root, "backend", "var", "council", slots.invocation, slots.draw);
    const receipt = join(root, "backend", "var", "council", slots.invocation, slots.receipt);
    const csv = (await readFile(draw, "utf8")).split("\n");
    const first = prepared.draw[0]!;
    const prefix = `${first.version},${first.date},${first.run_id},`;
    const before = `${prefix}${first.work_part_index},`;
    expect(csv[1]?.startsWith(before)).toBe(true);
    csv[1] = `${prefix}${(Number(first.work_part_index) + 1) % cell.shards},${csv[1]!.slice(before.length)}`;
    const tampered = Buffer.from(csv.join("\n"));
    await writeFile(draw, tampered);
    await writeFile(receipt, JSON.stringify({
      ...prepared.receipt, files: prepared.receipt.files.map((file: { path: string }) =>
        file.path === slots.draw ? { path: file.path, ...measureBytes(tampered) } : file),
    }));
    await expect(readPreparedPairs(root, cell, false)).rejects.toThrow();
  } finally { await rm(directory.scratch, { recursive: true }); }
}, 180_000);

test("the mapped Similarity worker proves a changed local draw without entering judge inference", async () => {
  const directory = await ownedSimilarityArchive();
  try {
    const trial = await prepareSimilarityOracle({ directory, nativeOrigin: "http://127.0.0.1:9" });
    trial.verify();
    const { root, cell, workerEnv, slots } = trial;
    const admitted = await readPreparedPairs(root, cell, false);
    const file = join(root, admitted.invocation, slots.draw);
    const corrupted = await readFile(file);
    corrupted[0] = corrupted[0]! ^ 1;
    await writeFile(file, corrupted);
    const signal = new AbortController().signal;
    expect(await runCouncilShard({ root, env: workerEnv, signal, serving: await bindRecordedCouncilServing(workerEnv, signal) })).toBe(2);
    expect(await Bun.file(join(root, slots.bundle, slots.invocation, slots.manifest)).exists()).toBe(false);
    await cp(join(root, slots.bundle), join(root, "backend/var/council/incoming", `council-metrics-${cell.judge_id}-${cell.date}-0`),
      { recursive: true });
    expect(await findCouncilIntegrityRefusal(root, {
      ...workerEnv, GITHUB_JOB: "save_council_results", COUNCIL_MATRIX: trial.matrix,
    })).toMatchObject({ refusal: {
      identity: { ...cell, preparation_sha256: admitted.receiptSha256 },
      evidence: { cause: "prepared-input-bytes", observed: measureBytes(corrupted) },
    } });
  } finally { await rm(directory.scratch, { recursive: true }); }
}, 180_000);

const registration = (name: "topic-tree-cases" | "topic-tree-verdicts" | "topic-metrics") =>
  ({ name, family: name, grain: "raw-and-compact" as const, prefix: [name], lifecycle_status: "active" as const });
const PlantedCase = listPlantedTreeCases(SimilarityCanariesSchema.parse(
  await Bun.file(join(ROOT, "config/judges/content-similarity-canaries.json")).json()).tree_cases)
  .find(held => held.task === "same_occurrence" && held.expected === "NO")!;

/** One planted question and one about two of the operator day's stories, as a topic run files them. */
async function seedTreeCases(root: string) {
  const story = (position: number) => createHash("sha256").update(`https://wire${position}.test/news`).digest("hex");
  const row = { date: DAY, run_id: `${DAY}-1`, task: "same_occurrence" as const, features: [], day_gap: 0, window: "live" };
  const written = await persistLedger({
    ledger: "topic-tree-cases", rowContract: TopicTreeCasesRowContract, outputRoot: join(root, "state"),
    registryEntry: registration("topic-tree-cases"),
    ledgerSettings: { format: "parquet", compression_raw: "zstd", compression_compact: "zstd" },
    writerContext: { run_id: `${DAY}-1`, attempt: 1, job: null, pipeline_name: "track-topics", task_name: "record",
      shard: 0, producer: "track-topics.record", git_sha: "a".repeat(40) },
    period: { tier: "raw", covers: DAY },
    rows: [
      { ...row, case_id: PlantedCase.case_id, subject_ids: [], sampling_probability: 1,
        planted_expected: PlantedCase.expected },
      { ...row, case_id: "operator-pair", sampling_probability: 0.5, planted_expected: null,
        subject_ids: [1, 2].map(position => ({ story_key: story(position), day: DAY,
          role: position === 1 ? "first" : "second", story_cluster_id: null, event_id: null })) },
    ].map(each => TopicTreeCasesRowContract.schema.parse(each)),
  });
  return written.files.map(file => `state/${file.path}`);
}

test("tree cases are answered after the pairs, and their verdicts and judge measures land", async () => {
  const directory = await ownedSimilarityArchive();
  try {
    const oracle = await prepareSimilarityOracle({ directory, nativeOrigin: "http://127.0.0.1:9", seed: seedTreeCases });
    const { root, cell, workerEnv } = oracle;
    oracle.verify();
    const signal = new AbortController().signal;
    const answer = { choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: '{"verdict":"NO"}' } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 } };
    expect(await withRecordedCouncilServing({
      root, env: workerEnv, signal, complete: async () => GenerateModelCompletionResponseSchema.parse(answer),
      use: serving => runCouncilShard({ root, env: workerEnv, signal, serving }),
    })).toBe(0);
    await oracle.stageWorker();
    const landed = await collectOnSeparateOrigin({ root, env: oracle.reportEnv(), expected: 0 });
    const verdicts = await readLandedLedger(
      landed, registration("topic-tree-verdicts"), cell.date, TopicTreeVerdictsRowContract);
    expect(verdicts.rows.map(each => [each.row.case_id, each.row.answer, each.row.readings_agree]).sort())
      .toEqual([["operator-pair", "NO", true], [PlantedCase.case_id, "NO", true]]);
    const metrics = await readLandedLedger(landed, registration("topic-metrics"), cell.date, TopicMetricsRowContract);
    expect(metrics.rows.find(each => each.row.metric_id === "judge_planted_caught")?.row)
      .toMatchObject({ numerator: 1, denominator: 1 });
  } finally { await rm(directory.scratch, { recursive: true }); }
}, 180_000);

test("Similarity files a ready-work interval when chat fails after readiness", async () => {
  const directory = await ownedSimilarityArchive();
  let chats = 0;
  try {
    const oracle = await prepareSimilarityOracle({ directory, nativeOrigin: "http://127.0.0.1:9" });
    const { root, cell, slots, workerEnv } = oracle;
    oracle.verify();
    const signal = new AbortController().signal;
    const measured = await withRecordedCouncilServing({
      root, env: workerEnv, signal,
      async complete() { chats++; throw new Error("Recorded chat failure"); },
      use: serving => withMachineOracle({
        root, cell, env: workerEnv, trial: false,
        work: env => runCouncilShard({ root, env, signal, serving }),
      }),
    });
    expect(measured.result).toBe(1);
    expect(chats).toBeGreaterThan(0);
    expect(measured.row).toMatchObject({
      outcome: "error", work_window: "ready-work", completed_count: null,
      started_at: expect.any(String), finished_at: expect.any(String), elapsed_ms: expect.any(Number),
      worker_cpu_time_ms: null, worker_rss_peak_kib: null,
      process_measurements: expect.arrayContaining([
        expect.objectContaining({ role: "similarity-api", slot: 0 }),
        expect.objectContaining({ role: "machine-api", slot: 0 }),
      ]),
    });
    expect(await Bun.file(join(root, slots.bundle, slots.invocation, slots.manifest)).exists()).toBe(false);
    const evidence = await Bun.file(join(root, slots.bundle, "similarity-judge", "hono-server-similarity-judge.json")).json();
    expect(evidence).toMatchObject({ startup: "ready", shutdown: "stopped" });
  } finally {
    await rm(directory.scratch, { recursive: true });
  }
}, 180_000);
