/** Replay the recorded native replies and read the collector's landed rows. */
import { expect, test } from "bun:test";
import { parse } from "csv-parse/sync";
import { cp, mkdir, rm, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ArtifactFileSchema } from "@idhazh/common-contracts";
import { createSimilarityJudgeApp } from "@idhazh/content-similarity-judge/app";
import { SIMILARITY_JUDGE_ID, SimilarityStartupSchema } from "@idhazh/content-similarity-judge/contracts";
import { SCORE_PREPARED_SIMILARITY_SHARD_PATH } from "@idhazh/content-similarity-judge/paths";
import { verifySimilarityOutput } from "@idhazh/content-similarity-judge/audit";
import { readPreparedPairs } from "@idhazh/content-similarity-judge/prepared";
import { SimilarityPairRowContract, SimilarityThresholdRowContract } from "@idhazh/content-similarity-judge/settle";
import { parseMachineServerEvidence } from "@idhazh/host-probes/machine-evidence";
import { COUNCIL_DIRECTORY, councilHostUptimeMs, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { findCouncilIntegrityRefusal } from "../src/council-integrity-veto";
import { reportMachineFile } from "../src/council-report-slots";
import { loadMachineRegistry, readCouncilTask } from "../src/retain-council-machine-evidence";
import { captureCouncilRunner, runCouncilMachineTask } from "../src/run-council-machine-task";
import { runCouncilShard } from "../src/run-council-shard";
import { requestSimilarityWorker } from "../src/request-similarity-worker";
import { withMachineOracle } from "./prepare-council-machine-oracle";
import { writeCouncilReport } from "../src/write-council-report";
import { appendShardEvents, exportVerifiedShard, utcStamp } from "../src/write-council-shard-bundle";
import { DAY, localCouncil, oracleArchive, output, prepareOracle, ROOT, RUN } from "./prepare-council-oracle";
import { GUARDRAILS_JUDGE_ID } from "@idhazh/model-guardrails/prepared-contracts";
import { ownedSimilarityArchive, prepareSimilarityOracle } from "./prepare-similarity-oracle";
import { typedPairRow } from "../../../services/content-similarity-judge/src/declare-similarity-pair-row";
import { recipeScorer } from "../../../services/content-similarity-judge/src/identify-similarity-score";
import { readSimilarityReviewSettings } from "../../../services/content-similarity-judge/src/read-similarity-preparation-settings";
import { prepareSimilarityJudge } from "../../../services/content-similarity-judge/src/score-prepared-pairs";
import { requestDigest } from "./capture-similarity-native";
import type { Exchange } from "./capture-similarity-native";
import { collectOnSeparateOrigin, readLandedLedger } from "./collect-on-separate-origin";

async function recorded() {
  const path = join(import.meta.dir, "similarity-native.json.gz");
  const bytes = new Uint8Array(await Bun.file(path).arrayBuffer());
  return JSON.parse(Buffer.from(Bun.gunzipSync(bytes)).toString("utf8")) as {
    build: string; platform: string; model_sha256: string; exchanges: Exchange[];
  };
}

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
    const planned = localCouncil(root, {
      ...env, EVENT_NAME: "workflow_dispatch", DISPATCH_DATE: DAY,
      DISPATCH_JUDGES: JSON.stringify([SIMILARITY_JUDGE_ID, GUARDRAILS_JUDGE_ID]),
    }, "night-plan");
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

function replay(exchanges: Exchange[], faults?: { stopAtCompletion: number; omitEvidenceAtCompletion: number }) {
  let cursor = 0, mismatches = 0, completions = 0;
  const pending = new Map<string, Exchange[]>();
  for (const exchange of exchanges) {
    const key = `${exchange.path}:${exchange.request_sha256}`;
    const queue = pending.get(key) ?? [];
    queue.push(exchange);
    pending.set(key, queue);
  }
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request, listener) {
    cursor++;
    const route = new URL(request.url).pathname;
    const next = request.method === "POST"
      ? pending.get(`${route}:${requestDigest(await request.json())}`)?.shift() : undefined;
    if (!next) {
      mismatches++;
      console.error(JSON.stringify({ event: "similarity_replay_request_mismatch", exchange: cursor, route }));
      return new Response(null, { status: 409 });
    }
    let response = next.response;
    if (route === "/completions" && faults !== undefined) {
      const completion = ++completions;
      if (completion === faults.stopAtCompletion) {
        listener.timeout(request, 0);
        await Bun.sleep(8_000);
      }
      if (completion === faults.omitEvidenceAtCompletion) {
        const { completion_probabilities: _withheld, ...evidence } = JSON.parse(response);
        response = JSON.stringify(evidence);
      }
    }
    return new Response(response, { headers: { "Content-Type": "application/json" } });
  } });
  return {
    origin: `http://127.0.0.1:${server.port}`,
    checked: () => ({ cursor, mismatches }), close: () => server.stop(true),
  };
}

function columns(csv: string) {
  const rows: Array<Record<string, string>> = parse(csv, { columns: true });
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

type SimilarityOracle = Awaited<ReturnType<typeof prepareSimilarityOracle>>;
const DrawKeys = [
  "e3c22595c266411bc9068cd19d2f84af7b2d81b136df9836be2dc7be53378c3b",
  "7c90afd620c3ca069b51fb27b10b8476e94b15f9efbf9db1bf6b426f81801cf2",
  "b8887f778488754548550e617a5d88b4515d2521348a3e8754b77f4281bff1ec",
] as const;

async function expectSimilarityDelivery(
  collection: Awaited<ReturnType<typeof collectOnSeparateOrigin>>, oracle: SimilarityOracle,
  judged: Awaited<ReturnType<SimilarityOracle["judged"]>>,
) {
  const { cell } = oracle;
  const registration = (name: string) => ({
    name, family: SIMILARITY_JUDGE_ID, prefix: [SIMILARITY_JUDGE_ID, name],
    grain: "raw-and-compact" as const, lifecycle_status: "active" as const,
  });
  const owner = { ...selectionIdentity(oracle), job: "save_council_results", shard: 0 };
  const pairs = await readLandedLedger(collection, registration("pair-verdicts"), cell.date, SimilarityPairRowContract);
  expect(pairs.envelope.identity).toMatchObject({ ...owner, producer: "stages.file_pair_verdicts" });
  // Settlement recomputes the two sampling columns, but must preserve the admitted grades.
  const grades = (values: ReturnType<typeof typedPairRow>[]) => values
    .map(({ slice_pairs_usable: _usable, sampling_chance: _chance, ...grade }) => grade)
    .sort((a, b) => a.pair_key.localeCompare(b.pair_key));
  const submitted = judged.verdict.map(typedPairRow);
  expect(grades(pairs.rows.map(({ row }) => row))).toEqual(grades(submitted));

  const threshold = await readLandedLedger(collection, registration("threshold-history"), cell.date, SimilarityThresholdRowContract);
  expect(threshold.envelope.identity).toMatchObject({ ...owner, producer: "stages.review_thresholds" });
  expect(threshold.rows).toHaveLength(1);
  const { row } = threshold.rows[0]!;
  const runner = columns(judged.runner);
  const { judge } = await readSimilarityReviewSettings(join(oracle.root, "config"));
  const { lower_start, upper_start } = judge.thresholds;
  // With no history, review holds the configured thresholds, not the draw's merge floor.
  expect(row).toMatchObject({
    date: cell.date, run_id: cell.run_id, runners_expected: cell.shards, runners_reported: 1,
    lower_threshold_before: lower_start, lower_threshold_after: lower_start, lower_held_because: "not_enough_evidence",
    upper_threshold_before: upper_start, upper_threshold_after: upper_start, upper_held_because: "not_enough_evidence",
    ...Object.fromEntries(["pairs_dealt", "pairs_valid", "pairs_agreed", "pairs_unreadable",
      "pairs_refused", "pairs_abandoned", "pairs_timed_out"].map(key => [key, Number(runner[key])])),
  });
}

test("prepared Similarity scoring retains native requests, both orders and costs through Git delivery", async () => {
  const directory = await ownedSimilarityArchive();
  const recording = await recorded();
  const native = replay(recording.exchanges);
  try {
    const oracle = await prepareSimilarityOracle({ directory, nativeOrigin: native.origin });
    const { root, slots, workerEnv } = oracle;
    const cfg = await Bun.file(join(root, "config/llama-cpp-pin.json")).json();
    const selection = JSON.parse(workerEnv.COUNCIL_SELECTION!);
    expect(recording.build).toBe(cfg.build);
    expect(recording.model_sha256).toBe(selection.judges[0].model.weights_sha256);
    const prepared = await oracle.preparation();
    expect(prepared.receipt).toMatchObject({ state: "ready", date: DAY, run_id: RUN, shards: 1 });
    expect(prepared.receipt.files.map((file: { path: string }) => file.path)).toEqual([slots.draw, slots.pool, slots.sampling]);
    const order = prepared.draw.map(row => row.pair_key);
    expect([...order].sort()).toEqual([...DrawKeys].sort());
    expect(new Set(prepared.draw.map(row => row.scorer_model))).toEqual(new Set([
      recipeScorer({ recipe_sha256: prepared.pool.histogram.stamp, encoder: oracle.encoder }),
    ]));
    oracle.verify();
    const machineEnv = { ...workerEnv, IDHAZH_MACHINE_APIS_READY: "true", COUNCIL_RETAIN_REPORT_EVIDENCE: "true" };
    const opening = await captureCouncilRunner({ root, env: machineEnv });
    if (opening?.unit_id === undefined) throw new Error("Missing verified Similarity opening fingerprint");
    const code = await runCouncilMachineTask({ root, env: machineEnv, command: [process.execPath, "-e", `
      import { runCouncilShard } from ${JSON.stringify(import.meta.resolve("../src/run-council-shard.ts"))};
      process.exitCode = await runCouncilShard({ root: process.cwd(), env: process.env, signal: new AbortController().signal });
    `] });
    expect(code).toBe(0);
    expect(native.checked()).toEqual({ cursor: recording.exchanges.length, mismatches: 0 });
    const evidence = await Bun.file(join(root, slots.bundle, "similarity-judge", "hono-server-similarity-judge.json")).json();
    expect(evidence).toMatchObject({ startup: "ready", shutdown: "stopped", exit_code: 0 });
    expect(evidence.identity).toMatchObject({ pid: evidence.pid, group: "similarity-judge" });
    const task = await readCouncilTask({
      root, store: slots.bundle, registry: await loadMachineRegistry(root), date: DAY, hostUnit: opening.unit_id,
      kind: "judge", subject: oracle.cell.judge_id, writer: {
        ...selectionIdentity(oracle), task_name: `judge-${oracle.cell.judge_id}`, shard: 0,
        pipeline_name: "council", job: null, producer: TASK_PERFORMANCE_PRODUCER,
      },
    });
    const row = task?.row;
    if (row === undefined || row.finished_at === null) throw new Error("Missing durable Similarity work window");
    const manifestStat = await stat(join(root, slots.bundle, slots.invocation, slots.manifest));
    expect(Date.parse(row.finished_at)).toBeGreaterThanOrEqual(Math.floor(manifestStat.mtimeMs));
    if (process.platform === "linux") {
      const machine = parseMachineServerEvidence(await Bun.file(join(root, slots.bundle, reportMachineFile)).json(), {
        run_id: workerEnv.GITHUB_RUN_ID!, attempt: oracle.cell.attempt,
      });
      const profile = machine.reported_profiles.find(profile => profile.identity.run_id === oracle.cell.run_id
        && profile.identity.task_name === `judge-${oracle.cell.judge_id}`);
      if (profile === undefined) throw new Error("Machine evidence is missing the owned judge measurement");
      const closing = profile.processes.worker.closing;
      const openingSample = profile.samples.find(sample => sample.phase === "opening");
      const ticks = closing.start_ticks;
      expect(closing.pid).toBe(evidence.pid);
      expect(ticks).toMatch(/^\d+$/);
      expect(openingSample?.processes.worker.start_ticks).toBe(ticks);
      expect(row).toMatchObject({ started_at: profile.started_at, finished_at: profile.finished_at, elapsed_ms: profile.elapsed_ms });
    } else {
      expect(row).toMatchObject({ worker_cpu_time_ms: null, machine_cpu_busy_pct: null, machine_memory_total_kib: null });
    }
    const judged = await oracle.judged();
    expect(row).toMatchObject({
      work_window: "ready-work", completed_count: judged.verdict.length, outcome: "success",
      model_calls: 12, tokens_in: 5200, tokens_out: 1584, drawn_pairs_per_minute: expect.any(Number),
    });
    const expected = [
      { answer: "YES", tokens: "720", margin: 0.2944962549890909,
        probabilities: "ab7c03b942f5ce216d7fd03166db86b26f0164fe7b580b95ecf398f543c8b152" },
      { answer: "NO", tokens: "722", margin: 0.7876390391908076,
        probabilities: "edd2b137a72883fc78da360f59443d12bc65b0eef4add43402121517c1778ba0" },
      { answer: "NO", tokens: "732", margin: null,
        probabilities: "fc9a8512861fe87fe7fd956cde481c32b298c157827580992800039bf14b719a" },
    ];
    const policy = {
      judge_policy_version: "2026-11-30",
      prompt_digest: "d00b0d2e8531bc96af43739d149d755d0a34b60ec03c86ace029f03aa49dde05",
      grammar_digest: "f655b6eabccaa63999d725a37eb8baeae901fd482e24741c4e27239121399ab2",
    };
    expect(judged.verdict.map(row => row.pair_key)).toEqual(order);
    for (const [index, key] of DrawKeys.entries()) {
      const row = judged.verdict.find(one => one.pair_key === key)!;
      const { answer, tokens, margin, probabilities } = expected[index]!;
      expect(row).toMatchObject({
        ...policy, date: DAY, run_id: RUN, work_part_index: "0", verdict: answer, verdict_swapped: answer,
        readings_agree: "True", grammar_applied: "True", tokens_in: tokens, tokens_out: "264",
      });
      expect(Number(row.decode_seconds)).toBeGreaterThan(0);
      expect(Number(row.judge_temperature)).toBe(0);
      expect(measureBytes(Buffer.from(row.first_token_probabilities)).sha256).toBe(probabilities);
      if (margin === null) expect(row.first_token_margin).toBe("");
      else expect(Number(row.first_token_margin)).toBeCloseTo(margin, 13);
    }
    const runner = columns(judged.runner);
    expect(runner).toMatchObject({
      ...policy, pairs_dealt: "3", pairs_valid: "3", pairs_agreed: "3", pairs_unreadable: "0",
      pairs_refused: "0", pairs_abandoned: "0", pairs_timed_out: "0",
    });
    const known = JSON.parse(runner.canary_answers!) as Record<string, unknown[]>;
    const knownBaseline = {
      "different-1": ["NO", "NO", 0.7376487430295089, null, 583, 0],
      "same-1": ["NO", "NO", 0.18478256728557277, 0.3515651420435725, 504, 0],
      "unclear-1": ["NO", "NO", 0.8174997353381352, 0.18442766616584477, 426, 0],
    } as const;
    expect(Object.keys(known).sort()).toEqual(Object.keys(knownBaseline).sort());
    for (const [key, baseline] of Object.entries(knownBaseline)) {
      const answer = known[key]!;
      expect(answer.slice(0, 2)).toEqual(baseline.slice(0, 2));
      expect(answer.slice(4)).toEqual(baseline.slice(4));
      for (const index of [2, 3]) {
        if (baseline[index] === null) expect(answer[index]).toBeNull();
        else expect(answer[index]).toBeCloseTo(Number(baseline[index]), 13);
      }
    }
    const run = columns(judged.outcome);
    expect(run).toMatchObject({
      evaluation_step: "evaluate_work_part", date: DAY, run_id: RUN, judge_id: SIMILARITY_JUDGE_ID,
      work_part_index: "0", work_part_count: "1", outcome: "completed", model_calls: "12", tokens_in: "5200", tokens_out: "1584",
    });
    expect(Number(run.model_seconds)).toBeGreaterThan(0);
    expect(judged.manifest).toMatchObject(oracle.cell);
    for (const name of [slots.verdict, slots.runner]) {
      const entry = judged.manifest.files.map((raw: unknown) => ArtifactFileSchema.parse(raw))
        .find((file: { path: string }) => file.path === name);
      expect(entry).toEqual({ path: name, ...measureBytes(await readFile(join(root, slots.bundle, slots.invocation, name))) });
    }
    await oracle.stageWorker();
    const collected = await collectOnSeparateOrigin({ root, env: oracle.reportEnv(), expected: 0 });
    expect(collected.revision).not.toBe(oracle.cell.git_sha);
    await expectSimilarityDelivery(collected, oracle, judged);
    expect(collected.events.find(event => event.event === "night-published")).toMatchObject({ landing: "landed", pushes: 1, code: 0 });
    const report = join(root, "similarity-council-report.md");
    await writeCouncilReport(root, { ...oracle.reportEnv(), GITHUB_STEP_SUMMARY: report });
    expect(await readFile(report, "utf8")).toContain("completed; exit 0 `ok`");
  } finally {
    await native.close();
    await rm(directory.scratch, { recursive: true });
  }
}, 180_000);

test("a flat singleton planner download binds the original receipt through real scoring", async () => {
  const directory = await ownedSimilarityArchive();
  const recording = await recorded();
  const native = replay(recording.exchanges);
  try {
    const oracle = await prepareSimilarityOracle({ directory, nativeOrigin: native.origin, flatPlanner: true });
    const { root, cell, workerEnv, slots } = oracle;
    const delivered = await readFile(join(root, COUNCIL_DIRECTORY, "incoming", slots.invocation, slots.receipt));
    expect(oracle.verify().stdout.toString()).toMatch(/^models_file=models\/[a-z0-9.-]+\.json\n$/);
    expect((await readPreparedPairs(root, cell, false)).receiptSha256).toBe(measureBytes(delivered).sha256);
    const settled = await withMachineOracle({
      root, cell, trial: false, env: workerEnv,
      work: env => runCouncilShard({ root, env, signal: new AbortController().signal }),
    });
    expect(settled.result).toBe(0);
    expect(settled.row).toMatchObject({
      work_window: "ready-work", worker_cpu_time_ms: null, worker_rss_peak_kib: null,
      process_measurements: expect.arrayContaining([
        expect.objectContaining({ role: "similarity-api", slot: 0 }),
        expect.objectContaining({ role: "machine-api", slot: 0 }),
      ]),
    });
    expect(native.checked()).toEqual({ cursor: recording.exchanges.length, mismatches: 0 });
    const judged = await oracle.judged();
    expect(judged.verdict.length).toBeGreaterThan(0);
    expect(judged.manifest).toMatchObject(cell);
  } finally {
    await native.close();
    await rm(directory.scratch, { recursive: true });
  }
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
    expect(prepared.sampling).toMatchObject({ date: DAY, run_id: RUN, attempt: 1, merge_floor: 0.85, lower_threshold: 0.7 });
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
        file.path === slots.draw ? { path: slots.draw, ...measureBytes(tampered) } : file),
    }));
    await expect(readPreparedPairs(root, cell, false)).rejects.toThrow();
  } finally {
    await rm(directory.scratch, { recursive: true });
  }
}, 180_000);

function selectionIdentity(oracle: SimilarityOracle) {
  const { run_id, attempt, git_sha } = oracle.cell;
  return { run_id, attempt, git_sha };
}

test("a stopped native request leaves only complete pair grades and a paused run stays private", async () => {
  const directory = await ownedSimilarityArchive();
  const record = await recorded();
  // Three known-answer pairs precede the first drawn pair; its score can change the order.
  const native = replay(record.exchanges, { omitEvidenceAtCompletion: 7, stopAtCompletion: 9 });
  try {
    const partial = await prepareSimilarityOracle({ directory, nativeOrigin: native.origin });
    const first = (await partial.preparation()).draw[0]!;
    const firstIndex = DrawKeys.findIndex(key => key === first.pair_key);
    expect(firstIndex).toBeGreaterThanOrEqual(0);
    partial.verify();
    const { root, workerEnv, cell } = partial;
    const { receiptSha256 } = await readPreparedPairs(root, cell, false);
    const model = JSON.parse(workerEnv.COUNCIL_SELECTION!).judges[0].model;
    const startup = SimilarityStartupSchema.parse({
      identity: { ...cell, preparation_sha256: receiptSha256 }, model, trial: false,
      deadline_uptime_ms: councilHostUptimeMs() + 20_000,
    });
    const timing = { started: performance.now(), startedAt: utcStamp() };
    const cancelled = new AbortController();
    const app = createSimilarityJudgeApp(await prepareSimilarityJudge(root, startup));
    const request = (body: object, signal?: AbortSignal) => app.fetch(new Request(
      `${native.origin}${SCORE_PREPARED_SIMILARITY_SHARD_PATH}`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
        ...(signal === undefined ? {} : { signal }) },
    ));
    expect((await request({ ...startup.identity, path: "state" })).status).toBe(400);
    expect((await request({ ...startup.identity, attempt: startup.identity.attempt + 1 })).status).toBe(403);
    cancelled.abort();
    expect((await request(startup.identity, cancelled.signal)).status).toBe(409);
    expect(native.checked()).toEqual({ cursor: 0, mismatches: 0 });
    await app.close();
    const signal = new AbortController().signal;
    const { result, exported } = await requestSimilarityWorker({
      root, prepared: startup, signal, remainingMs: 4_000,
      use: async worker => {
        const result = await worker.request();
        const verified = await verifySimilarityOutput(root, startup, result);
        const exported = await exportVerifiedShard({ root, timing, startup, signal: worker.signal, result, verified });
        return { result, exported };
      },
    });
    expect(result.outcome).toBe("stopped_on_deadline");
    expect(result.model_calls).toBe(9);
    expect(exported).toMatchObject({ code: 1, completedCount: 1 });
    await appendShardEvents({ root, cell, code: exported.code, outcome: result.outcome, signal });
    const selected = await partial.judged();
    expect(selected.verdict).toHaveLength(1);
    expect(selected.verdict[0]).toMatchObject({
      pair_key: first.pair_key, verdict: "", verdict_swapped: ["YES", "NO", "NO"][firstIndex],
      grammar_applied: "False", readings_agree: "False", tokens_in: ["720", "722", "732"][firstIndex], tokens_out: "264",
    });
    const counts = columns(selected.runner);
    expect(counts.pairs_timed_out).toBe("1");
    expect(Number(counts.pairs_abandoned)).toBe(Number(counts.pairs_dealt) - selected.verdict.length);
    await partial.stageWorker();
    const cancelledSettlement = await collectOnSeparateOrigin({ root, env: partial.reportEnv(1, "cancelled"), expected: 1 });
    expect(cancelledSettlement.revision).toBe(cell.git_sha);
    expect(cancelledSettlement.paths).toEqual([]);
    const collected = await collectOnSeparateOrigin({ root, env: partial.reportEnv(1, "failure"), expected: 1 });
    expect(collected.revision).not.toBe(cell.git_sha);
    expect(collected.events.find(event => event.event === "night-published")).toMatchObject({ landing: "landed", pushes: 1, code: 1 });
    await expectSimilarityDelivery(collected, partial, selected);
  } finally {
    await native.close();
    await rm(directory.scratch, { recursive: true });
  }
  const trialDirectory = await ownedSimilarityArchive();
  const trialNative = replay(record.exchanges);
  try {
    const trial = await prepareSimilarityOracle({ directory: trialDirectory, nativeOrigin: trialNative.origin, paused: true });
    trial.verify();
    expect(await runCouncilShard({ root: trial.root, env: trial.workerEnv, signal: new AbortController().signal })).toBe(0);
    expect(trialNative.checked()).toEqual({ cursor: record.exchanges.length, mismatches: 0 });
    expect((await trial.judged()).verdict.length).toBeGreaterThan(1);
    await trial.stageWorker();
    const published = await collectOnSeparateOrigin({ root: trial.root, env: trial.reportEnv(), expected: 0 });
    expect(published.revision).toBe(trial.cell.git_sha);
    expect(published.paths).toEqual([]);
    expect(trial.slots.verdict).toStartWith("scratch/");
    const outcome = join(trial.root, "backend", "var", "council", trial.slots.invocation, trial.slots.scratch,
      "outcomes", trial.cell.judge_id, "combine-judge-results.csv");
    expect(await readFile(outcome, "utf8")).toContain(",completed,,");
  } finally {
    await trialNative.close();
    await rm(trialDirectory.scratch, { recursive: true });
  }
}, 300_000);

test("the mapped Similarity worker proves a changed local draw without entering judge inference", async () => {
  const directory = await ownedSimilarityArchive();
  const native = replay([]);
  try {
    const trial = await prepareSimilarityOracle({ directory, nativeOrigin: native.origin });
    trial.verify();
    const { root, cell, workerEnv, slots } = trial;
    const admitted = await readPreparedPairs(root, cell, false);
    const file = join(root, admitted.invocation, slots.draw);
    const corrupted = await readFile(file);
    corrupted[0] = corrupted[0]! ^ 1;
    await writeFile(file, corrupted);
    expect(await runCouncilShard({ root, env: workerEnv, signal: new AbortController().signal })).toBe(2);
    expect(native.checked()).toEqual({ cursor: 0, mismatches: 0 });
    expect(await Bun.file(join(root, slots.bundle, slots.invocation, slots.manifest)).exists()).toBe(false);
    await cp(join(root, slots.bundle), join(root, "backend/var/council/incoming", `council-metrics-${cell.judge_id}-${cell.date}-0`),
      { recursive: true });
    expect(await findCouncilIntegrityRefusal(root, {
      ...workerEnv, GITHUB_JOB: "save_council_results", COUNCIL_MATRIX: trial.matrix,
    })).toMatchObject({ refusal: {
      identity: { ...cell, preparation_sha256: admitted.receiptSha256 },
      evidence: { cause: "prepared-input-bytes", observed: measureBytes(corrupted) },
    } });
  } finally {
    await native.close();
    await rm(directory.scratch, { recursive: true });
  }
}, 180_000);
