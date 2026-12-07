/** Compare the existing Python judge and the owned TypeScript API using the same native replies. */
import { expect, test } from "bun:test";
import { tableFromIPC } from "apache-arrow";
import { parse } from "csv-parse/sync";
import { readParquet } from "parquet-wasm/node";
import { cp, rm, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ArtifactFileSchema } from "@idhazh/common-contracts";
import { createSimilarityJudgeApp } from "@idhazh/content-similarity-judge/app";
import { SimilarityStartupSchema } from "@idhazh/content-similarity-judge/contracts";
import { SCORE_PREPARED_SIMILARITY_SHARD_PATH } from "@idhazh/content-similarity-judge/paths";
import { verifySimilarityOutput } from "@idhazh/content-similarity-judge/audit";
import { readPreparedPairs } from "@idhazh/content-similarity-judge/prepared";
import { parseMachineServerEvidence } from "@idhazh/host-probes/machine-evidence";
import { councilHostUptimeMs, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { findCouncilIntegrityRefusal } from "../src/council-integrity-veto";
import { collectorEventFile, reportMachineFile } from "../src/council-report-slots";
import { captureCouncilRunner, runCouncilMachineTask } from "../src/run-council-machine-task";
import { runCouncilShard } from "../src/run-council-shard";
import { requestSimilarityWorker } from "../src/request-similarity-worker";
import { writeCouncilReport } from "../src/write-council-report";
import { exportVerifiedShard, utcStamp } from "../src/write-council-shard-bundle";
import { command, DAY, oracleArchive, ROOT } from "./prepare-council-oracle";
import { prepareSimilarityOracle } from "./prepare-similarity-oracle";
import { prepareSimilarityJudge } from "../../../services/content-similarity-judge/src/score-prepared-pairs";
import { requestDigest } from "./capture-similarity-native";
import type { Exchange } from "./capture-similarity-native";
import { collectOnSeparateOrigin } from "./collect-on-separate-origin";

async function recorded() {
  const path = join(import.meta.dir, "similarity-native.json.gz");
  const bytes = new Uint8Array(await Bun.file(path).arrayBuffer());
  return JSON.parse(Buffer.from(Bun.gunzipSync(bytes)).toString("utf8")) as {
    build: string; platform: string; model_sha256: string; exchanges: Exchange[];
  };
}

function replay(exchanges: Exchange[], stopBefore?: number) {
  let cursor = 0;
  let mismatches = 0;
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(request, listener) {
    const next = exchanges[cursor++];
    if (request.method !== "POST" || !next || next.path !== new URL(request.url).pathname
      || next.request_sha256 !== requestDigest(await request.json())) {
      mismatches++;
      console.error(JSON.stringify({ event: "similarity_replay_request_mismatch", exchange: cursor, expected_route: next?.path }));
      return new Response(null, { status: 409 });
    }
    if (cursor === stopBefore) {
      listener.timeout(request, 0);
      await Bun.sleep(8_000);
    }
    return new Response(next.response, { headers: { "Content-Type": "application/json" } });
  } });
  return {
    origin: `http://127.0.0.1:${server.port}`, reset: () => { cursor = 0; mismatches = 0; },
    checked: () => ({ cursor, mismatches }), close: () => server.stop(true),
  };
}

function columns(csv: string) {
  const rows: Array<Record<string, string>> = parse(csv, { columns: true });
  expect(rows).toHaveLength(1);
  return rows[0]!;
}

function thresholdDecision(row: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(row).filter(([key]) =>
    /^(lower|upper)_/.test(key) && !key.endsWith("_evidence") || [
      "runners_expected", "runners_reported", "pairs_dealt", "pairs_valid", "pairs_agreed",
      "pairs_refused", "pairs_abandoned", "pairs_timed_out", "canary_kappa", "canary_kappa_pairs",
      "judge_policy_version", "judge_model", "prompt_digest", "grammar_digest",
    ].includes(key)));
}

function threshold(oracle: Awaited<ReturnType<typeof prepareSimilarityOracle>>,
  result: Awaited<ReturnType<typeof oracle.collect>>) {
  if (!result.threshold) throw new Error("The real collector did not publish a threshold row");
  const bytes = command(oracle.root, oracle.workerEnv,
    ["git", "--no-pager", "--git-dir", oracle.origin, "show", `${result.revision}:${result.threshold}`]).stdout;
  const table = tableFromIPC(readParquet(bytes).intoIPCStream());
  expect(table.numRows).toBe(1);
  return table.get(0)!.toJSON() as Record<string, unknown>;
}

function semanticRows(bytes: Uint8Array) {
  const table = tableFromIPC(readParquet(bytes).intoIPCStream());
  const rows = table.toArray().map(row => Object.fromEntries(Object.entries(row.toJSON()).map(([key, value]) => {
    if (typeof value === "string" && (value.startsWith("{") || value.startsWith("["))) return [key, JSON.parse(value)];
    return [key, value];
  })));
  return { fields: table.schema.fields.map(field => field.name), rows };
}

test("prepared Similarity scoring retains native requests, both orders, costs and the original thresholds", async () => {
  const directory = await oracleArchive();
  const recording = await recorded();
  const native = replay(recording.exchanges);
  try {
    const original = await prepareSimilarityOracle({ directory, nativeOrigin: native.origin });
    const migrated = await prepareSimilarityOracle({ directory, nativeOrigin: native.origin, typescript: true });
    const cfg = await Bun.file(join(migrated.root, "config/llama-cpp-pin.json")).json();
    const selection = JSON.parse(migrated.workerEnv.COUNCIL_SELECTION!);
    expect(recording.build).toBe(cfg.build);
    expect(recording.model_sha256).toBe(selection.judges[0].model.weights_sha256);
    const pythonDraw = await original.preparation(), typescriptDraw = await migrated.preparation();
    expect(typescriptDraw.receipt.state).toBe("ready");
    expect(typescriptDraw.receipt.files.map((file: { path: string }) => file.path))
      .toEqual(pythonDraw.receipt.files.map((file: { path: string }) => file.path));
    expect(typescriptDraw.draw.map(row => row.pair_key)).toEqual(pythonDraw.draw.map(row => row.pair_key));
    expect(typescriptDraw.sampling).toEqual(pythonDraw.sampling);
    expect(typescriptDraw.pool).toEqual(pythonDraw.pool);
    original.verify();
    await original.pythonShard();
    expect(native.checked()).toEqual({ cursor: recording.exchanges.length, mismatches: 0 });

    native.reset();
    migrated.verify();
    const { root, slots, workerEnv } = migrated;
    const machineEnv = { ...workerEnv, IDHAZH_MACHINE_APIS_READY: "true", COUNCIL_RETAIN_REPORT_EVIDENCE: "true" };
    const opening = await captureCouncilRunner({ root, env: machineEnv });
    expect(opening).toBeDefined();
    const code = await runCouncilMachineTask({
      root, env: machineEnv, command: ["bun", "run", "--no-install", join(ROOT, "tools/council-caller/src/run-council-shard.ts")],
    });
    expect(code).toBe(0);
    expect(native.checked()).toEqual({ cursor: recording.exchanges.length, mismatches: 0 });
    const evidence = await Bun.file(join(root, slots.bundle, "similarity-judge", "hono-server-similarity-judge.json")).json();
    expect(evidence).toMatchObject({ startup: "ready", shutdown: "stopped", exit_code: 0 });
    expect(evidence.identity).toMatchObject({ pid: evidence.pid, group: "similarity-judge" });
    const task = `${slots.bundle}/machine-receipts/${DAY}/council-judge-${migrated.cell.judge_id}-0-task-performance.json`;
    if (process.platform === "linux") {
      expect(await Bun.file(join(root, task)).json()).toMatchObject({
        identity: { ...selectionIdentity(migrated), task_name: `judge-${migrated.cell.judge_id}`, shard: 0 },
      });
      const machine = parseMachineServerEvidence(await Bun.file(join(root, slots.bundle, reportMachineFile)).json(), {
        run_id: workerEnv.GITHUB_RUN_ID!, attempt: migrated.cell.attempt,
      });
      const profile = machine.reported_profiles.find(profile => profile.identity.run_id === migrated.cell.run_id
        && profile.identity.task_name === `judge-${migrated.cell.judge_id}`);
      if (profile === undefined) throw new Error("Machine evidence is missing the owned judge measurement");
      const closing = profile.processes.worker.closing;
      const openingSample = profile.samples.find(sample => sample.phase === "opening");
      const ticks = closing.start_ticks;
      expect(closing.pid).toBe(evidence.pid);
      expect(ticks).toMatch(/^\d+$/);
      expect(openingSample?.processes.worker.start_ticks).toBe(ticks);
    }
    const left = await original.judged(), right = await migrated.judged();
    expect(right.verdict.length).toBeGreaterThan(1);
    for (const [index, row] of right.verdict.entries()) {
      const baseline = left.verdict[index]!;
      for (const field of Object.keys(row) as Array<keyof typeof row>) {
        if (field === "first_token_margin" && row[field] !== "") {
          expect(Number(row[field])).toBeCloseTo(Number(baseline[field]), 13);
        } else if (field === "decode_seconds") {
          expect(Number(row[field])).toBeGreaterThan(0);
        } else if (field === "judge_temperature") {
          expect(Number(row[field])).toBe(Number(baseline[field]));
        } else if (field === "first_token_probabilities") {
          expect(measureBytes(Buffer.from(row[field]))).toEqual(measureBytes(Buffer.from(baseline[field])));
        } else {
          expect(row[field]).toBe(baseline[field]);
        }
      }
    }
    const runner = columns(right.runner);
    const baselineRunner = columns(left.runner);
    for (const key of ["pairs_dealt", "pairs_valid", "pairs_agreed", "pairs_unreadable", "pairs_refused",
      "pairs_abandoned", "pairs_timed_out", "judge_policy_version", "prompt_digest", "grammar_digest"]) {
      expect(runner[key]).toBe(baselineRunner[key]);
    }
    const known = JSON.parse(runner.canary_answers!) as Record<string, unknown[]>;
    const knownBaseline = JSON.parse(baselineRunner.canary_answers!) as Record<string, unknown[]>;
    expect(Object.keys(known).sort()).toEqual(Object.keys(knownBaseline).sort());
    for (const [key, answer] of Object.entries(known)) {
      expect(answer.slice(0, 2)).toEqual(knownBaseline[key]!.slice(0, 2));
      expect(answer.slice(4)).toEqual(knownBaseline[key]!.slice(4));
      for (const index of [2, 3]) {
        if (typeof answer[index] === "number") expect(answer[index]).toBeCloseTo(Number(knownBaseline[key]![index]), 13);
        else expect(answer[index]).toBeNull();
      }
    }
    const run = columns(right.outcome), baseRun = columns(left.outcome);
    for (const key of ["evaluation_step", "date", "run_id", "judge_id", "work_part_index", "work_part_count",
      "outcome", "model_calls", "tokens_in", "tokens_out"]) expect(run[key]).toBe(baseRun[key]);
    expect(Number(run.model_seconds)).toBeGreaterThan(0);
    expect(right.manifest).toMatchObject(migrated.cell);
    for (const name of [slots.verdict, slots.runner]) {
      const entry = right.manifest.files.map((raw: unknown) => ArtifactFileSchema.parse(raw))
        .find((file: { path: string }) => file.path === name);
      expect(entry).toEqual({ path: name, ...measureBytes(await readFile(join(root, slots.bundle, slots.invocation, name))) });
    }
    const afterPython = await original.collect(), afterTs = await migrated.collect();
    expect(thresholdDecision(threshold(migrated, afterTs))).toEqual(thresholdDecision(threshold(original, afterPython)));
    const collected = await collectOnSeparateOrigin({ root, origin: migrated.origin, env: afterTs.reportEnv, expected: 0 });
    const prefix = "/content-similarity-judge/";
    for (const path of afterTs.paths.filter(path => path.includes(prefix))) {
      const parent = path.slice(0, path.lastIndexOf("/") + 1);
      const delivered = collected.paths.find(name => name.startsWith(parent));
      expect(delivered).toBeDefined();
      const reference = command(root, workerEnv,
        ["git", "--git-dir", migrated.origin, "show", `${afterTs.revision}:${path}`]).stdout;
      expect(semanticRows(collected.remoteBytes(delivered!))).toEqual(semanticRows(reference));
    }
    expect(collected.events.find(event => event.event === "night-published")).toMatchObject({ landing: "landed", pushes: 1, code: 0 });
    const report = join(root, "similarity-council-report.md");
    await writeCouncilReport(root, { ...afterTs.reportEnv, GITHUB_STEP_SUMMARY: report });
    expect(await readFile(report, "utf8")).toContain("completed; exit 0 `ok`");
    expect(afterTs.paths.some(path => path.startsWith("state/raw/content-similarity-judge/pair-verdicts/"))).toBe(true);
  } finally {
    await native.close();
    await rm(directory.scratch, { recursive: true });
  }
}, 180_000);

test("the configured-width canonical draw retains the original slice deal, not the CSV offset", async () => {
  const directory = await oracleArchive();
  try {
    const options = { directory, nativeOrigin: "http://127.0.0.1:9", configuredWidth: true } as const;
    const original = await prepareSimilarityOracle(options);
    const migrated = await prepareSimilarityOracle({ ...options, typescript: true });
    const left = await original.preparation(), right = await migrated.preparation();
    expect(original.cell.shards).toBeGreaterThan(1);
    expect(new Set(left.draw.map(row => row.slice_low)).size).toBeGreaterThan(1);
    expect(left.draw.some((row, index) => Number(row.work_part_index) !== index % original.cell.shards)).toBe(true);
    const assignments = (rows: typeof left.draw) => rows.map(row => ({
      pair: row.pair_key, shard: row.work_part_index, slice: [row.bucket, row.slice_low, row.slice_high],
      available: row.slice_pairs_available, drawn: row.slice_pairs_judged,
    }));
    expect(assignments(right.draw)).toEqual(assignments(left.draw));
    expect(right.sampling).toEqual(left.sampling);
    expect(right.pool).toEqual(left.pool);
    original.verify();
    migrated.verify();
    for (const oracle of [original, migrated]) {
      for (let shard = 0; shard < oracle.cell.shards; shard++) {
        const accepted = await readPreparedPairs(oracle.root, { ...oracle.cell, shard }, false);
        expect(accepted.rows.map(row => row.pair_key)).toEqual(left.draw.filter(row => Number(row.work_part_index) === shard)
          .map(row => row.pair_key));
      }
    }
    const { root, cell, slots } = migrated;
    const draw = join(root, "backend", "var", "council", slots.invocation, slots.draw);
    const receipt = join(root, "backend", "var", "council", slots.invocation, slots.receipt);
    const csv = (await readFile(draw, "utf8")).split("\n");
    const first = right.draw[0]!;
    const prefix = `${first.version},${first.date},${first.run_id},`;
    const before = `${prefix}${first.work_part_index},`;
    expect(csv[1]?.startsWith(before)).toBe(true);
    csv[1] = `${prefix}${(Number(first.work_part_index) + 1) % cell.shards},${csv[1]!.slice(before.length)}`;
    const tampered = Buffer.from(csv.join("\n"));
    await writeFile(draw, tampered);
    await writeFile(receipt, JSON.stringify({
      ...right.receipt, files: right.receipt.files.map((file: { path: string }) =>
        file.path === slots.draw ? { path: slots.draw, ...measureBytes(tampered) } : file),
    }));
    await expect(readPreparedPairs(root, cell, false)).rejects.toThrow();
  } finally {
    await rm(directory.scratch, { recursive: true });
  }
}, 180_000);

function selectionIdentity(oracle: Awaited<ReturnType<typeof prepareSimilarityOracle>>) {
  const { run_id, attempt, git_sha } = oracle.cell;
  return { run_id, attempt, git_sha };
}

test("a stopped native request leaves only complete pair grades and a paused run stays private", async () => {
  const directory = await oracleArchive();
  const record = await recorded();
  const completions = record.exchanges.map((exchange, index) => exchange.path === "/completions" ? index + 1 : 0)
    .filter(index => index > 0);
  const forward = completions[6];
  const withoutEvidence = record.exchanges.map((exchange, index) => {
    if (index + 1 !== forward) return exchange;
    const { completion_probabilities: _withheld, ...body } = JSON.parse(exchange.response);
    return { ...exchange, response: JSON.stringify(body) };
  });
  const reference = replay(withoutEvidence);
  const native = replay(withoutEvidence, completions[8]);
  try {
    expect(completions.length).toBeGreaterThan(8); // Three known-answer pairs and one full draw pair precede the stall.
    const original = await prepareSimilarityOracle({ directory, nativeOrigin: reference.origin });
    original.verify();
    await original.pythonShard();
    expect(reference.checked()).toEqual({ cursor: record.exchanges.length, mismatches: 0 });
    const refused = (await original.judged()).verdict[0]!;
    expect(refused.verdict).toBe("");
    expect(refused.grammar_applied).toBe("False");
    const partial = await prepareSimilarityOracle({ directory, nativeOrigin: native.origin });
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
    const result = await requestSimilarityWorker({
      root, prepared: startup, env: workerEnv, signal, remainingMs: 4_000, started() {},
    });
    expect(result.outcome).toBe("stopped_on_deadline");
    expect(result.model_calls).toBe(9);
    expect(await exportVerifiedShard({
      root, timing, startup, signal, result, verified: await verifySimilarityOutput(root, startup, result),
    })).toBe(1);
    const selected = await partial.judged();
    expect(selected.verdict).toHaveLength(1);
    expect(selected.verdict[0]).toMatchObject({
      pair_key: refused.pair_key, verdict: refused.verdict, verdict_swapped: refused.verdict_swapped,
      grammar_applied: refused.grammar_applied, readings_agree: refused.readings_agree,
      tokens_in: refused.tokens_in, tokens_out: refused.tokens_out,
    });
    const counts = columns(selected.runner);
    expect(counts.pairs_timed_out).toBe("1");
    expect(Number(counts.pairs_abandoned)).toBe(Number(counts.pairs_dealt) - selected.verdict.length);
    const cancelledSettlement = await partial.collect(1, "cancelled");
    expect(cancelledSettlement.revision).toBe(cell.git_sha);
    await rm(join(root, collectorEventFile), { force: true });
    const stopped = await partial.collect(1, "failure", false);
    expect(stopped.revision).not.toBe(cell.git_sha);
    expect(stopped.threshold).toBeDefined();
    const collected = await collectOnSeparateOrigin({ root, origin: partial.origin, env: stopped.reportEnv, expected: 1 });
    expect(collected.events.find(event => event.event === "night-published")).toMatchObject({ landing: "landed", pushes: 1, code: 1 });
    expect(collected.paths.some(path => path.startsWith("state/raw/content-similarity-judge/threshold-history/"))).toBe(true);
  } finally {
    await reference.close();
    await native.close();
    await rm(directory.scratch, { recursive: true });
  }
  const trialDirectory = await oracleArchive();
  const trialNative = replay(record.exchanges);
  try {
    const trial = await prepareSimilarityOracle({ directory: trialDirectory, nativeOrigin: trialNative.origin, paused: true });
    trial.verify();
    expect(await runCouncilShard({ root: trial.root, env: trial.workerEnv, signal: new AbortController().signal })).toBe(0);
    expect(trialNative.checked()).toEqual({ cursor: record.exchanges.length, mismatches: 0 });
    expect((await trial.judged()).verdict.length).toBeGreaterThan(1);
    const published = await trial.collect();
    expect(published.revision).toBe(trial.cell.git_sha);
    expect(published.paths).toEqual([]);
  } finally {
    await trialNative.close();
    await rm(trialDirectory.scratch, { recursive: true });
  }
}, 300_000);

test("the mapped Similarity worker proves a changed local draw without entering inference", async () => {
  const directory = await oracleArchive();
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
