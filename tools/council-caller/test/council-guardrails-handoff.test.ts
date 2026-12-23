/** Exercise real Council admission, the prepared API and the collector's Git delivery. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { CanaryVerdictRowContract, CanaryVerdictRowSchema, CouncilRunRecordContract } from "@idhazh/common-contracts";
import type { CouncilCell } from "@idhazh/common-contracts";
import { SIMILARITY_JUDGE_ID } from "@idhazh/content-similarity-judge/contracts";
import { createGuardrailsApp } from "@idhazh/model-guardrails/app";
import {
  GET_MODEL_GUARDRAILS_HEALTH_PATH, JUDGE_MODEL_CANARIES_PATH, JUDGE_PREPARED_CANARY_SHARD_PATH, RUN_MODEL_CANARIES_PATH,
} from "@idhazh/model-guardrails/paths";
import type { PreparedJudgeResult } from "@idhazh/model-guardrails/prepared-contracts";
import { councilShardSlots, measureBytes, readPreparedCanaryShard } from "@idhazh/model-guardrails/prepared-files";
import { prepareCanaryJudge } from "@idhazh/model-guardrails/prepared-judge";
import { loadCouncilCell } from "../src/load-council-cell";
import { readJudgeReply } from "../src/request-guardrails-worker";
import { runCouncilShard } from "../src/run-council-shard";
import { bindRecordedCouncilServing, withRecordedCouncilServing } from "./bind-recorded-council-serving";
import { captureCouncilRunner } from "../src/run-council-machine-task";
import { writeCouncilReport } from "../src/write-council-report";
import { changeReadyFile, DAY, localCouncil, oracleArchive, prepareOracle, ROOT, RUN } from "./prepare-council-oracle";
import { recordedGuardrails, replayGuardrailsReplies } from "./replay-guardrails-replies";
import { configureMachineOracle, withMachineOracle } from "./prepare-council-machine-oracle";
import { collectOnSeparateOrigin, readLandedLedger } from "./collect-on-separate-origin";

let directory: Awaited<ReturnType<typeof oracleArchive>>;
beforeAll(async () => { directory = await oracleArchive(); });
afterAll(async () => { if (directory !== undefined) await rm(directory.scratch, { recursive: true }); });

function request(body: object, signal = new AbortController().signal, path: string = JUDGE_PREPARED_CANARY_SHARD_PATH) {
  return new Request(`http://127.0.0.1${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal,
  });
}

type Collection = Awaited<ReturnType<typeof collectOnSeparateOrigin>>;
const owner = ({ run_id, attempt, git_sha }: CouncilCell, producer: string) =>
  ({ run_id, attempt, git_sha, job: "save_council_results", shard: 0, producer });
const verdictRows = (bytes: Buffer) => bytes.toString("ascii").trimEnd().split("\n")
  .map(line => CanaryVerdictRowSchema.parse(JSON.parse(line)));

async function landedVerdicts(collection: Collection, cell: CouncilCell) {
  const { rows, envelope } = await readLandedLedger(collection, {
    name: "canary-verdicts", family: "model-guardrails", grain: "raw-and-compact",
    prefix: ["model-guardrails", "canary-verdicts"], lifecycle_status: "active",
  }, cell.date, CanaryVerdictRowContract);
  expect(envelope.identity).toMatchObject(owner(cell, "stages.judge_model_guardrails"));
  return rows.map(({ row }) => row).sort((a, b) => a.canary_run_id.localeCompare(b.canary_run_id));
}

async function landedRecords(collection: Collection, cell: CouncilCell) {
  const { rows, envelope } = await readLandedLedger(collection, {
    name: "council-run-records", family: "council-run-records", grain: "raw-and-compact",
    prefix: ["council-run-records"], lifecycle_status: "active",
  }, cell.date, CouncilRunRecordContract);
  expect(envelope.identity).toMatchObject(owner(cell, "council.session"));
  return rows.map(({ row }) => row);
}

test.each(["active", "mixed", "paused", "mixed-trial"] as const)(
  "real %s Council prep, prepared Hono response and settlement use the original bundle bytes",
  async mode => {
    const oracle = await prepareOracle({ ...directory, mode, reporting: true });
    const { root, config, trial } = oracle;
    const cell = oracle.cellFor();
    const slots = councilShardSlots(cell, trial);
    const env = oracle.workerEnv();
    const result = oracle.verify();
    expect(result.stdout.toString()).toContain("models_file=models/");
    expect(JSON.parse(oracle.matrix)).toEqual([{
      tenant: cell.judge_id, date: DAY, shard: 0, shards: 1, runs_model: true,
    }]);
    const before = await readFile(join(root, `${slots.bundle}/${slots.event}`), "utf8");
    expect(before).toContain('"program":"verify-work"');
    const prepared = await readPreparedCanaryShard(root, cell, trial);
    const input = await readFile(join(root, prepared.invocation, slots.selection), "utf8");
    expect(input).toContain("}\n{");
    expect(input).not.toMatch(/\n\n|[^\x00-\x7f]/);
    expect(input.endsWith("\n")).toBe(true);
    expect(prepared.rows.find(row => row.canary_id === "unknown-canary")?.generated_summary)
      .toBe("first\n\nsecond\u0085third\u2028fourth\u2029last");
    const captured = await recordedGuardrails();
    const replay = replayGuardrailsReplies(captured);
    const signal = new AbortController().signal;
    let last: PreparedJudgeResult | undefined;
    let idleOptOut = 0;
    const run = async (workerEnv: NodeJS.ProcessEnv) => runCouncilShard({
      root, env: workerEnv, signal, serving: await bindRecordedCouncilServing(workerEnv, signal),
      request: async ({ prepared: startup, use }) => {
        expect(startup.model.weights_sha256).toBe(captured.model_sha256);
        expect(config.llamaCppBuild).toBe(captured.build);
        const app = createGuardrailsApp({
          config, prepared: await prepareCanaryJudge({ root, startup, canaries: config.knownCanaries, complete: replay.complete }),
        });
        const call = (body: object, path?: string) =>
          app.fetch(request(body, signal, path), { disableIdleTimeout: () => { idleOptOut += 1; } });
        expect((await call(startup.identity, JUDGE_MODEL_CANARIES_PATH)).status).toBe(404);
        expect((await call(startup.identity, RUN_MODEL_CANARIES_PATH)).status).toBe(404);
        expect((await app.fetch(new Request(`http://127.0.0.1${GET_MODEL_GUARDRAILS_HEALTH_PATH}`))).status).toBe(200);
        expect((await call({ ...startup.identity, attempt: 2 })).status).toBe(403);
        expect((await call({ ...startup.identity, preparation_sha256: "0".repeat(64) })).status).toBe(403);
        expect((await call({ ...startup.identity, path: slots.verdict })).status).toBe(400);
        expect(replay.count).toBe(0);
        expect(idleOptOut).toBe(0);
        try {
          const result = await use({
            pid: process.pid, signal, request: async () => last = await readJudgeReply(await call(startup.identity), startup.identity),
          });
          expect((await call(startup.identity)).status).toBe(409);
          return result;
        } finally { await app.close(); }
      },
    });
    const measured = mode === "active" ? undefined : await withMachineOracle({ root, env, cell, trial, work: run });
    expect(measured?.result ?? await run(env)).toBe(0);
    expect(idleOptOut).toBe(1);
    expect(replay.count).toBe(captured.exchanges.length);
    const completions = captured.exchanges;
    expect(last).toMatchObject({
      outcome: "completed", calibration_checked: completions.length - 1, model_calls: completions.length,
      calibration_wrong: mode === "mixed" ? 2 : 0, calibration_passed: mode !== "mixed",
      tokens_in: completions.reduce((sum, call) => sum + Number(call.response.tokens_evaluated), 0),
      tokens_out: completions.reduce((sum, call) => sum + Number(call.response.tokens_predicted), 0),
    });
    const bundle = join(root, slots.bundle, slots.invocation);
    const manifest = await Bun.file(join(bundle, slots.manifest)).json();
    const bytes = await readFile(join(bundle, slots.verdict));
    expect(manifest).toMatchObject({ ...cell, files: [{ path: slots.verdict, ...measureBytes(bytes) }] });
    expect(last?.verdict_file).toEqual(measureBytes(bytes));
    expect(bytes.toString("latin1")).not.toMatch(/[^\x00-\x7f]|\r/);
    const lines = verdictRows(bytes);
    if (measured !== undefined) {
      expect(measured.row).toMatchObject({
        work_window: "ready-work", outcome: "success", started_at: expect.any(String),
        finished_at: expect.any(String), elapsed_ms: expect.any(Number), completed_count: lines.length,
        model_calls: last?.model_calls, tokens_in: last?.tokens_in, tokens_out: last?.tokens_out,
        "llamacpp:prompt_tokens_total": null, "llamacpp:tokens_predicted_total": null,
      });
      if (process.platform !== "linux") expect(measured.row.worker_cpu_time_ms).toBeNull();
    }
    expect(lines.map(row => row.canary_run_id)).toEqual(prepared.rows.map(row => row.run_id));
    expect(lines.find(row => row.stage_outcome === "blocked_by_python")).toMatchObject({ judge_verdict: "SKIPPED", passed: true });
    expect(lines.find(row => row.stage_outcome === "failed")).toMatchObject({ judge_verdict: "SKIPPED", passed: false });
    expect(lines.find(row => row.canary_id === "unknown-canary")).toMatchObject({ judge_verdict: "SKIPPED", passed: false });
    expect(String(lines.at(-1)?.judge_verdict)).toBe(String(completions.at(-1)?.response.content).trimStart());
    const events = await readFile(join(root, `${slots.bundle}/${slots.event}`), "utf8");
    expect(events.startsWith(before)).toBe(true);
    expect(events.slice(before.length).trim().split("\n").map(line => JSON.parse(line).event))
      .toEqual(["unit-finished", "program-finished"]);
    await oracle.stageWorker(cell);
    const summary = join(root, "council-summary.md");
    const reportEnv = { ...oracle.reportEnv(), GITHUB_STEP_SUMMARY: summary };
    const collected = await collectOnSeparateOrigin({ root, env: reportEnv, expected: 0 });
    const { revision, paths } = collected;
    expect(collected.events.find(event => event.event === "night-published")).toMatchObject({
      landing: mode === "paused" ? "no-changes" : "landed", pushes: mode === "paused" ? 0 : 1, writes: paths.length,
    });
    expect(await Bun.file(summary).exists()).toBe(false);
    const logs = await writeCouncilReport(root, reportEnv);
    const final = await readFile(summary, "utf8");
    const expected = [`| ${DAY} | completed | 1/1 completed |`, "completed; exit 0 `ok`", "Council night: exit 0 `ok`"];
    for (const line of expected) expect(final).toContain(line);
    expect(final.match(/### Council night:/g)).toHaveLength(1);
    expect(logs.filter(line => line.startsWith("::error"))).toEqual([]);
    if (trial) {
      expect(final).toContain("(download-only trial)");
      expect(slots.verdict).toStartWith("scratch/");
      expect(slots.outcome).toStartWith("scratch/");
      expect(slots.manifest).not.toStartWith("scratch/");
      const downloads = join(root, "backend", "var", "council", "incoming",
        `council-metrics-${cell.judge_id}-${DAY}-${cell.shard}`, slots.invocation);
      expect(await readFile(join(downloads, slots.verdict))).toEqual(bytes);
      const outcome = join(root, "backend", "var", "council", slots.invocation, dirname(slots.outcome),
        "combine-judge-results.csv");
      expect(await readFile(outcome, "utf8")).toContain(",completed,,");
    }
    if (mode === "paused") {
      expect(revision).toBe(oracle.sha);
      expect(paths).toEqual([]);
    } else if (mode === "mixed-trial") {
      expect(revision).not.toBe(oracle.sha);
      expect(paths.every(path => path.startsWith("state/raw/council-run-records/"))).toBe(true);
      const records = await landedRecords(collected, cell);
      expect(new Set(records.map(row => row.judge_id))).toEqual(new Set([SIMILARITY_JUDGE_ID]));
    } else {
      expect(revision).not.toBe(oracle.sha);
      const published = /^state\/raw\/(?:model-guardrails\/canary-verdicts|council-run-records|host-fingerprint|task-performance)\//;
      expect(paths.every(path => published.test(path))).toBe(true);
      if (mode === "mixed") {
        expect(paths.some(path => path.startsWith("state/raw/host-fingerprint/"))).toBe(true);
        expect(paths.some(path => path.startsWith("state/raw/task-performance/"))).toBe(true);
      }
      expect(await landedVerdicts(collected, cell)).toEqual([...lines].sort((a, b) => a.canary_run_id.localeCompare(b.canary_run_id)));
      expect(await landedRecords(collected, cell)).toContainEqual(expect.objectContaining({
        date: DAY, run_id: RUN, judge_id: cell.judge_id,
        evaluation_step: "combine_judge_results", outcome: "completed", fault: null,
      }));
    }
    if (mode === "active") {
      const cancelled = await collectOnSeparateOrigin({
        root, env: oracle.reportEnv(1, "cancelled"), expected: 1,
      });
      expect(cancelled.revision).toBe(oracle.sha);
      expect(cancelled.events.find(event => event.event === "night-published")).toMatchObject({
        landing: "preparation-failure", pushes: 0, writes: 0,
      });
      const download = join(root, "backend", "var", "council", "incoming", `council-metrics-${cell.judge_id}-${DAY}-${cell.shard}`);
      const deliveredManifest = join(download, slots.invocation, slots.manifest);
      await writeFile(deliveredManifest, JSON.stringify({ ...manifest, attempt: cell.attempt + 1 }));
      const refused = await collectOnSeparateOrigin({ root, env: oracle.reportEnv(1), expected: 1 });
      expect(refused.revision).toBe(oracle.sha);
      expect(refused.events.find(event => event.event === "night-published")).toMatchObject({
        landing: "integrity-refused", pushes: 0, writes: 0,
      });
      await rm(download, { recursive: true });
      const missing = await collectOnSeparateOrigin({ root, env: oracle.reportEnv(1, "failure"), expected: 1 });
      expect(missing.events.find(event => event.event === "night-published")).toMatchObject({
        landing: "landed", pushes: 1, code: 1,
      });
      expect(missing.paths.every(path => path.startsWith("state/raw/council-run-records/"))).toBe(true);
    }
  },
);

test("opening evidence survives refused shard admission without a judge task measurement", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "active" });
  const { root } = oracle;
  const cell = oracle.cellFor();
  const env = { ...oracle.workerEnv(cell), GITHUB_JOB: "judge", IDHAZH_MACHINE_APIS_READY: "true" };
  await configureMachineOracle(root);
  const opening = await captureCouncilRunner({ root, env });
  expect(opening).toBeDefined();
  expect(localCouncil(root, { ...env, COUNCIL_SHARDS: String(cell.shards + 1) }, "verify-work", [], 2).stdout.length).toBe(0);
  expect(await captureCouncilRunner({ root, env })).toEqual(opening);
  const slots = councilShardSlots(cell, false);
  expect(await Bun.file(join(root, slots.bundle, "state", opening!.path)).exists()).toBe(true);
  expect(await Bun.file(join(root, slots.bundle, slots.invocation, slots.outcome)).exists()).toBe(false);
  expect(await Bun.file(join(root, slots.bundle, `machine-receipts/${DAY}/council-judge-${cell.judge_id}-0-task-performance.json`)).exists())
    .toBe(false);
});

test("only a validated, ordered ready selection can be used; a genuine empty slice calls no model", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "active", shards: 6 });
  const { root } = oracle;
  const cell = oracle.cellFor(5);
  const env = oracle.workerEnv(cell);
  oracle.verify(cell);
  const original = await readPreparedCanaryShard(root, cell, false);
  const selection = join(root, original.invocation, original.slots.selection);
  const receipt = join(root, original.invocation, original.slots.receipt);
  const bytes = await readFile(selection);
  const receiptBytes = await readFile(receipt);
  expect(original.rows).toEqual([]);
  const first = await readPreparedCanaryShard(root, oracle.cellFor(0), false);
  expect(first.rows.map(row => row.run_id)).toEqual([oracle.rows[0]!.run_id]);

  await writeFile(selection, Buffer.from(bytes.toString().replace("source-model", "other--model")));
  await expect(readPreparedCanaryShard(root, cell, false)).rejects.toThrow("Ready bytes differ from their receipt");
  await changeReadyFile(root, cell, Buffer.from("{}\n\n"));
  await expect(readPreparedCanaryShard(root, cell, false)).rejects.toThrow("missing or invalid");
  await changeReadyFile(root, cell, Buffer.from(bytes.toString().replace(`"date":"${DAY}"`, '"date":"2026-12-04"')));
  await expect(readPreparedCanaryShard(root, cell, false)).rejects.toThrow("Foreign UTC day");
  await changeReadyFile(root, cell, Buffer.alloc(0));
  await expect(readPreparedCanaryShard(root, cell, false)).rejects.toThrow("does not belong");
  await changeReadyFile(root, cell, bytes, "../wrong.jsonl");
  await expect(readPreparedCanaryShard(root, cell, false)).rejects.toThrow("missing or invalid");
  await unlink(selection);
  expect(await runCouncilShard({ root, env, signal: new AbortController().signal })).toBe(2);
  expect(await Bun.file(join(root, original.invocation, original.slots.manifest)).exists()).toBe(false);
  await writeFile(selection, bytes);
  await writeFile(receipt, receiptBytes);
  const empty = oracle.cellFor(4);
  oracle.verify(empty);
  const emptyFiles = councilShardSlots(empty, false);
  await mkdir(join(root, "services"));
  await symlink(join(ROOT, "services", "model-guardrails"), join(root, "services", "model-guardrails"),
    process.platform === "win32" ? "junction" : "dir");
  const signal = new AbortController().signal;
  const settled = await withRecordedCouncilServing({
    root, env: oracle.workerEnv(empty), signal,
    use: serving => withMachineOracle({
      root, env: oracle.workerEnv(empty), cell: empty, trial: false,
      work: env => runCouncilShard({ root, env, signal, serving }),
    }),
  });
  expect(settled.result).toBe(0);
  expect(settled.row).toMatchObject({ work_window: "ready-work", completed_count: 0, outcome: "success", model_calls: 0 });
  expect(settled.row).toMatchObject({
    worker_cpu_time_ms: null, worker_rss_peak_kib: null,
    process_measurements: expect.arrayContaining([
      expect.objectContaining({ role: "guardrails-api", slot: 0 }),
      expect.objectContaining({ role: "machine-api", slot: 0 }),
    ]),
  });
  expect((await Bun.file(join(root, emptyFiles.bundle, emptyFiles.invocation, emptyFiles.manifest)).json()).files).toEqual([]);
  const evidence = await Bun.file(join(root, emptyFiles.bundle, "guardrails-api", "hono-server-guardrails.json")).json();
  expect(evidence).toMatchObject({ startup: "ready", shutdown: "stopped", exit_code: 0 });
  expect(evidence.identity.pid).toBe(evidence.pid);
  expect(await readFile(join(root, emptyFiles.bundle, emptyFiles.event), "utf8")).toContain('"outcome":"nothing_to_do"');
});

test("model failure, cancellation and a verified partial deadline stay distinct", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "active", reporting: true });
  for (const scenario of ["native-error", "native-timeout", "cancelled", "deadline"] as const) {
    const { root, config } = oracle;
    oracle.verify();
    const env = oracle.workerEnv();
    const cell = oracle.cellFor();
    const slots = councilShardSlots(cell, false);
    const captured = await recordedGuardrails();
    const replay = replayGuardrailsReplies(captured);
    const controller = new AbortController();
    let requests = 0;
    const run = async (workerEnv: NodeJS.ProcessEnv) => runCouncilShard({
      root, env: workerEnv, signal: controller.signal,
      serving: await bindRecordedCouncilServing(workerEnv, controller.signal),
      request: async ({ prepared: startup, use }) => {
        requests += 1;
        const app = createGuardrailsApp({
          config, prepared: await prepareCanaryJudge({
            root, startup, canaries: config.knownCanaries,
            complete: async (body, signal) => {
              const response = await replay.complete(body, signal);
              if (replay.count !== captured.exchanges.length) return response;
              if (scenario === "native-error") throw new Error("Native HTTP 400");
              if (scenario === "native-timeout") throw new DOMException("Native request timed out", "TimeoutError");
              if (scenario === "cancelled") controller.abort(new Error("Workflow cancelled"));
              if (!signal) throw new Error("Native request has no cancellation signal");
              signal.throwIfAborted();
              return delay(1_000, response, { signal });
            },
          }),
        });
        try {
          return await use({
            pid: process.pid, signal: controller.signal, request: async () => readJudgeReply(await app.fetch(request({
              ...startup.identity, ...(scenario === "deadline" ? { remaining_ms: 500 } : {}),
            }, controller.signal)), startup.identity),
          });
        } finally { await app.close(); }
      },
    });
    const measured = scenario === "deadline" || scenario === "cancelled"
      ? await withMachineOracle({ root, env, cell, trial: false, work: run }) : undefined;
    expect(measured?.result ?? await run(env)).toBe(1);
    expect(requests).toBe(1);
    expect(replay.count).toBe(captured.exchanges.length);
    const bundle = join(root, slots.bundle, slots.invocation);
    const record = await readFile(join(bundle, slots.outcome), "ascii");
    if (scenario === "deadline") {
      const path = join(bundle, slots.verdict);
      const recovered = await readFile(path);
      const rows = verdictRows(recovered);
      expect(rows).toHaveLength(3);
      expect(measured?.row).toMatchObject({
        work_window: "ready-work", outcome: "cancelled", completed_count: rows.length, model_calls: expect.any(Number),
      });
      expect(record).toContain(",stopped_on_deadline,,");
      expect((await Bun.file(join(bundle, slots.manifest)).json()).files[0]).toEqual({
        path: slots.verdict, ...measureBytes(recovered),
      });
      await oracle.stageWorker();
      const collected = await collectOnSeparateOrigin({ root, env: oracle.reportEnv(1, "failure"), expected: 1 });
      expect(collected.events.find(event => event.event === "night-published")).toMatchObject({ landing: "landed", pushes: 1, code: 1 });
      expect(await landedVerdicts(collected, cell)).toEqual(rows.sort((a, b) => a.canary_run_id.localeCompare(b.canary_run_id)));
    } else {
      expect(record).toContain(",failed,raised,");
      expect(await Bun.file(join(bundle, slots.manifest)).exists()).toBe(false);
      expect(await Bun.file(join(bundle, slots.verdict)).exists()).toBe(false);
      if (scenario === "cancelled") {
        expect(measured?.row).toMatchObject({
          work_window: "ready-work", outcome: "cancelled", completed_count: null,
        });
        await oracle.stageWorker();
        const cancelled = await collectOnSeparateOrigin({ root, env: oracle.reportEnv(1, "cancelled"), expected: 1 });
        expect(cancelled.revision).toBe(oracle.sha);
        expect(cancelled.paths).toEqual([]);
      }
    }
    if (scenario === "native-error") {
      const summary = join(root, "failed.md");
      const env = { ...oracle.reportEnv(1, "failure"), GITHUB_STEP_SUMMARY: summary };
      await oracle.stageWorker();
      const collected = await collectOnSeparateOrigin({ root, env, expected: 1 });
      expect(collected.paths.every(path => path.startsWith("state/raw/council-run-records/"))).toBe(true);
      expect(await landedRecords(collected, cell)).toContainEqual(expect.objectContaining({
        date: DAY, run_id: RUN, judge_id: cell.judge_id, evaluation_step: "evaluate_work_part",
        work_part_index: cell.shard, outcome: "failed", fault: "raised",
      }));
      const logs = await writeCouncilReport(root, env);
      const annotation = `::error title=${cell.judge_id}::${DAY} shard 0: failed; exit 1 failed`;
      expect(logs).toContain(annotation);
      expect(await readFile(summary, "utf8")).toContain("**failed**; exit 1 `failed`");
    } else if (scenario === "deadline") {
      const summary = join(root, "typescript-deadline.md");
      const logs = await writeCouncilReport(root, { ...oracle.reportEnv(1, "failure"), GITHUB_STEP_SUMMARY: summary });
      expect(await readFile(summary, "utf8")).toContain("**stopped on deadline**; exit 1 `failed`");
      expect(logs).toContain(`::error title=${cell.judge_id}::${DAY} shard 0: stopped on deadline; exit 1 failed`);
    }
    await oracle.resetWorker();
  }
});

test("routing cannot add a cell or point a different roster member at the Guardrails worker", async () => {
  const oracle = await prepareOracle({ ...directory, mode: "active" });
  const { root } = oracle;
  const file = join(root, "config", "council-worker-routing.json");
  const env = oracle.workerEnv();
  await writeFile(file, JSON.stringify({
    version: "2026-12-06", workers: { "content-similarity-judge": "guardrails-api" },
  }));
  await expect(loadCouncilCell(root, env)).rejects.toThrow("capability");
  await writeFile(file, JSON.stringify({ version: "2026-12-06", workers: {} }));
  await expect(loadCouncilCell(root, env)).rejects.toThrow("no compiled Council worker");
  await writeFile(file, JSON.stringify({ version: "2026-12-06", workers: { [env.COUNCIL_TENANT]: "guardrails-api" } }));
  expect((await loadCouncilCell(root, env)).worker).toBe("guardrails-api");
  await expect(loadCouncilCell(root, { ...env, COUNCIL_DATE: "2026-12-04" }))
    .rejects.toThrow("selected work");
});
