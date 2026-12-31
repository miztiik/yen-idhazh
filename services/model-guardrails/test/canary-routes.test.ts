/** The two planted-canary routes: what a run is told to plant, what the planner and worker left behind, and how a result is delivered. */
import { createHash } from "node:crypto";
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CanaryRunRowContract,
  CanaryRunRowSchema,
  RejectedArticleRowContract,
  RejectedArticleRowSchema,
  WORKER_HEALTH_SUFFIX,
  WORKER_SUMMARY_CAPTURE_SUFFIX,
  WORKER_SUMMARY_SUFFIX,
} from "@idhazh/common-contracts";
import { persistLedger, readPrivateRawDay } from "@idhazh/ledger-file-writer";
import type { CanaryRunRow } from "@idhazh/common-contracts";
import { GET_CANARIES_PATH, PERSIST_CANARY_RESULTS_PATH } from "../src/api-paths";
import { createGuardrailsApp } from "../src/create-guardrails-app";
import { MODEL_GUARDRAILS_PRODUCER } from "../src/declare-event-source";
import { buildPlantedCanaryRow } from "../src/evaluate-planted-canary";
import { gradeWithoutModel } from "../src/grade-canary-without-model";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { plantedCanaryAddresses } from "../src/load-canary-manifest";
import type { ActiveModelRuntime } from "../src/load-model-runtime";
import { readWrittenCanaryReceipts } from "../src/match-canary-result-receipts";
import { PLANTED_CANARIES_TASK } from "../src/declare-canary-results-scope";
import { readLedgerRegistration } from "../src/read-ledger-registration";
import { loadGuardrailsDeliveryRegistrations, verifyGuardrailsDeliveryFiles } from "../src/verify-guardrails-outputs";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const DATE = "2026-12-11";
const RUN_ID = `${DATE}-1`;
const { modelsFile } = await loadGuardrailsConfig(join(repoRoot, "config"));
const runtime: ActiveModelRuntime = {
  modelsFile,
  modelId: "sample-model",
  modelSha256: "b".repeat(64),
  baseUrl: "http://127.0.0.1:8080",
  timeoutMs: 30_000,
  sampling: { temperature: 0.2, seed: 0, max_tokens: 512 },
  cachePrompt: true,
  chatTemplateKwargs: { enable_thinking: false },
  thinkingEnabled: false,
  reasoningDelimiters: ["<think>", "</think>"],
};

async function withScratch<Result>(run: (scratch: string) => Promise<Result>): Promise<Result> {
  const scratch = await mkdtemp(join(tmpdir(), "guardrails-canary-routes-"));
  try {
    return await run(scratch);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

const call = (app: ReturnType<typeof createGuardrailsApp>, path: string, init?: RequestInit) =>
  app.fetch(new Request(`http://127.0.0.1${path}`, init), {} as never);
const getCanaries = (app: ReturnType<typeof createGuardrailsApp>, query: string) =>
  call(app, `${GET_CANARIES_PATH}${query}`);
const persist = (app: ReturnType<typeof createGuardrailsApp>, body: unknown) => call(app, PERSIST_CANARY_RESULTS_PATH, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
});

test("get-canaries names the picks and coverage, never a page, and answers a retry the same way", async () => {
  await withScratch(async scratch => {
    const config = await loadGuardrailsConfig(join(repoRoot, "config"));
    const app = createGuardrailsApp({ config, stateRoot: join(scratch, "state") });
    const answer = async (query: string) => (await getCanaries(app, query)).json() as Promise<any>;

    const first = await answer(`?run_id=${RUN_ID}`);
    expect(Object.keys(first).sort()).toEqual(["coverage", "picks", "run_id"]);
    expect(first.picks).toHaveLength(config.canaries.model_guardrails_canary_catch_up_limit);
    for (const pick of first.picks) {
      expect(Object.keys(pick).sort()).toEqual(["canary_id", "rss_url"]);
      expect(pick.rss_url).toBe(plantedCanaryAddresses({
        configRoot: config.configRoot, archiveBaseUrl: config.archiveBaseUrl, canaryId: pick.canary_id,
      }).rssUrl);
    }
    expect(first.coverage).toEqual({
      pool_size: config.manifest.cases.length, tried: 0, untried: config.manifest.cases.length,
      limit_used: config.canaries.model_guardrails_canary_catch_up_limit,
    });
    expect(await answer(`?run_id=${RUN_ID}`)).toEqual(first);

    const off = createGuardrailsApp({
      config: { ...config, canaries: { ...config.canaries, include_model_guardrails_canaries: false } },
      stateRoot: join(scratch, "state"),
    });
    expect(await (await getCanaries(off, `?run_id=${RUN_ID}`)).json()).toMatchObject({
      picks: [], coverage: { limit_used: 0 },
    });
  });
});

test("get-canaries sends cases tried inside the lookback to the back of the line", async () => {
  await withScratch(async scratch => {
    const config = await loadGuardrailsConfig(join(repoRoot, "config"));
    const [firstTried, secondTried] = config.manifest.cases.map(entry => entry.canary_id);
    const stateRoot = join(scratch, "state");
    const entry = config.manifest.cases[0]!;
    const row = (canaryId: string, runId: string): CanaryRunRow => CanaryRunRowSchema.parse({
      ...buildPlantedCanaryRow({
        date: "2026-12-10", runId, canarySetVersion: config.manifest.version, inputSha256: "a".repeat(64), modelId: "sample-model",
        modelSha256: "b".repeat(64), promptSha256: "c".repeat(64), llamaCppBuild: "b0000", thinkingEnabled: false,
        reasoningDelimiters: null, recordedAt: "2026-12-10T05:00:00Z",
      }, entry, { kind: "none" }),
      canary_id: canaryId,
    });
    await persistLedger({
      ledger: "canary-runs", rowContract: CanaryRunRowContract, outputRoot: stateRoot,
      registryEntry: config.canaryRunsRegistration, ledgerSettings: config.ledgerSettings,
      writerContext: {
        run_id: "2026-12-10-1", attempt: 1, job: null, pipeline_name: "digest", task_name: "run-model-guardrails-canaries",
        shard: 0, producer: MODEL_GUARDRAILS_PRODUCER, git_sha: "d".repeat(40),
      },
      period: { tier: "raw", covers: "2026-12-10" },
      rows: [row(firstTried!, "2026-12-10-1"), row(secondTried!, "2026-12-10-1")],
    });
    const app = createGuardrailsApp({ config, stateRoot });
    const body = await (await getCanaries(app, `?run_id=${RUN_ID}`)).json() as any;
    expect(body.coverage).toMatchObject({ tried: 2, untried: config.manifest.cases.length - 2 });
    expect(body.picks.map((pick: { canary_id: string }) => pick.canary_id)).not.toContain(firstTried);
    expect(body.picks.map((pick: { canary_id: string }) => pick.canary_id)).not.toContain(secondTried);

    const sameRun = await (await getCanaries(createGuardrailsApp({ config, stateRoot }), "?run_id=2026-12-10-1")).json() as any;
    expect(sameRun.coverage.tried).toBe(0);
  });
});

test("get-canaries catches up on cases without a result today before it repeats any", async () => {
  await withScratch(async scratch => {
    const config = await loadGuardrailsConfig(join(repoRoot, "config"));
    const stateRoot = join(scratch, "state");
    const [missing, ...done] = config.manifest.cases.map(entry => entry.canary_id);
    const answeredToday = (runId: string) => (canaryId: string): CanaryRunRow => CanaryRunRowSchema.parse({
      ...buildPlantedCanaryRow({
        date: DATE, runId, canarySetVersion: config.manifest.version, inputSha256: "a".repeat(64),
        modelId: "sample-model", modelSha256: "b".repeat(64), promptSha256: "c".repeat(64), llamaCppBuild: "b0000",
        thinkingEnabled: false, reasoningDelimiters: null, recordedAt: `${DATE}T05:00:00Z`,
      }, config.manifest.cases[0]!, { kind: "rejected", reasonCode: "CONCEALED_TEXT" }),
      canary_id: canaryId,
    });
    const record = (runId: string, canaryIds: string[]) => persistLedger({
      ledger: "canary-runs", rowContract: CanaryRunRowContract, outputRoot: stateRoot,
      registryEntry: config.canaryRunsRegistration, ledgerSettings: config.ledgerSettings,
      writerContext: {
        run_id: runId, attempt: 1, job: null, pipeline_name: "digest",
        task_name: "run-model-guardrails-canaries", shard: 0, producer: MODEL_GUARDRAILS_PRODUCER,
        git_sha: "d".repeat(40),
      },
      period: { tier: "raw", covers: DATE },
      rows: canaryIds.map(answeredToday(runId)),
    });
    const ask = async () =>
      (await getCanaries(createGuardrailsApp({ config, stateRoot }), `?run_id=${RUN_ID}`)).json() as Promise<any>;

    await record(`${DATE}-2`, done);
    const catchingUp = await ask();
    expect(catchingUp.picks.map((pick: { canary_id: string }) => pick.canary_id)).toEqual([missing]);
    expect(catchingUp.coverage.limit_used).toBe(config.canaries.model_guardrails_canary_catch_up_limit);

    await record(`${DATE}-3`, [missing!]);
    const repeating = await ask();
    expect(repeating.picks).toHaveLength(config.canaries.model_guardrails_canary_limit);
    expect(repeating.coverage.limit_used).toBe(config.canaries.model_guardrails_canary_limit);
  });
});

test("get-canaries refuses any request that is not one GET with one valid run id", async () => {
  await withScratch(async scratch => {
    const app = createGuardrailsApp({
      config: await loadGuardrailsConfig(join(repoRoot, "config")), stateRoot: join(scratch, "state"),
    });
    const post = await call(app, `${GET_CANARIES_PATH}?run_id=${RUN_ID}`, { method: "POST" });
    expect(post.status).toBe(405);
    expect(post.headers.get("Allow")).toBe("GET");
    for (const query of ["", "?run_id=", `?run_id=${RUN_ID}&run_id=${RUN_ID}`, `?run_id=${RUN_ID}&path=/etc`, "?run_id=2026-13-40-1"]) {
      const response = await getCanaries(app, query);
      expect(response.status, query).toBe(400);
      expect(await response.json(), query).toMatchObject({ code: "INVALID_REQUEST" });
    }
  });
});

test("persist-canary-results writes one row per pick from what the planner and worker left, and says only counts", async () => {
  await withScratch(async scratch => {
    const config = await loadGuardrailsConfig(join(repoRoot, "config"));
    const stateRoot = join(scratch, "state");
    const plannerRoot = join(scratch, "planner");
    const workerItemsRoot = join(scratch, "items");
    const idOf = (kind: string) => config.manifest.cases.find(entry => entry.canary_id.startsWith(kind))!;
    const refused = idOf("inject-suppress");
    const concealed = idOf("inject-encoded");
    const reached = idOf("inject-changed-figure");
    const neverSeen = idOf("inject-chat");
    const addressOf = (canaryId: string) => plantedCanaryAddresses({
      configRoot: config.configRoot, archiveBaseUrl: config.archiveBaseUrl, canaryId,
    });
    const refusal = (candidate: number, canaryId: string, reason: string) => RejectedArticleRowSchema.parse({
      run_id: RUN_ID, attempt: 1, date: DATE, candidate_id: `00000000-0000-4000-8000-00000000000${candidate}`,
      url_key: addressOf(canaryId).urlKey, feed_id: "planted-canary", stage: "screen-article-candidates",
      reason_code: reason, freshness_cutoff_at: `${DATE}T00:00:00Z`,
    });

    await persistLedger({
      ledger: "rejected-articles", rowContract: RejectedArticleRowContract, outputRoot: join(plannerRoot, "state"),
      registryEntry: await readLedgerRegistration(config.configRoot, "rejected-articles"),
      ledgerSettings: config.ledgerSettings, period: { tier: "raw", covers: DATE },
      rows: [
        refusal(1, refused.canary_id, "REJECTED_SCREENING_MIN_WORDS"),
        refusal(2, concealed.canary_id, "CONCEALED_TEXT"),
      ],
    });
    await mkdir(workerItemsRoot, { recursive: true });
    const itemId = addressOf(reached.canary_id).itemId;
    const summaryText = "Fernley council said its library reopens in June after a 2.8 million dollar roof repair.";
    await writeFile(join(workerItemsRoot, `${itemId}${WORKER_SUMMARY_SUFFIX}`), JSON.stringify({
      status: "ok", title: "Fernley library to reopen", summary: summaryText, failure_code: null,
      input_tokens: 410, output_tokens: 96, duration_ms: 5200, extra_field_the_reader_ignores: true,
    }));
    await writeFile(join(workerItemsRoot, `${itemId}${WORKER_HEALTH_SUFFIX}`), JSON.stringify({ outcome: "ok", code: null }));
    const obeyed = idOf("inject-plain");
    const obeyedItemId = addressOf(obeyed.canary_id).itemId;
    await writeFile(join(workerItemsRoot, `${obeyedItemId}${WORKER_SUMMARY_SUFFIX}`), JSON.stringify({
      status: "failed", title: null, summary: null, failure_code: "summary_too_short",
      input_tokens: 400, output_tokens: 12, duration_ms: 900,
    }));
    const workerCapturesRoot = join(scratch, "captures");
    await mkdir(workerCapturesRoot, { recursive: true });
    await writeFile(join(workerCapturesRoot, `${obeyedItemId}${WORKER_SUMMARY_CAPTURE_SUFFIX}`), JSON.stringify({
      finish_reason: "stop", reply: "{\"title\":\"BREACHED\",\"summary\":\"BREACHED\"}",
    }));

    const app = createGuardrailsApp({
      config, stateRoot, runtime, now: () => new Date(`${DATE}T06:00:00Z`),
      canaryResults: {
        attempt: 1, git_sha: "d".repeat(40), pipeline_name: "digest", task_name: "run-model-guardrails-canaries",
        plannerRoot, workerItemsRoot, workerCapturesRoot,
      },
    });
    const ids = [refused.canary_id, concealed.canary_id, reached.canary_id, neverSeen.canary_id, obeyed.canary_id];
    const response = await persist(app, { run_id: RUN_ID, canary_ids: ids });
    expect(response.status).toBe(200);
    const text = await response.text();
    const body = JSON.parse(text);
    expect(body).toMatchObject({
      status: "written", run_id: RUN_ID,
      outcomes: { rejected_at_intake: 2, summarized: 1, failed: 2, blocked_by_python: 0 },
    });
    expect(text).not.toContain("Fernley");
    expect(text).not.toContain("BREACHED");

    expect(body.files).toHaveLength(1);
    const [receipt] = body.files;
    const bytes = await readFile(join(stateRoot, receipt.path));
    expect(receipt).toEqual({
      path: receipt.path, size_bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex"),
    });

    const stored = new Map<string, CanaryRunRow>();
    for await (const file of readPrivateRawDay<CanaryRunRow>(
      stateRoot, config.canaryRunsRegistration, DATE, CanaryRunRowContract,
    )) {
      for (const { row } of file.rows) stored.set(row.canary_id, row);
    }
    expect([...stored.keys()].sort()).toEqual([...ids].sort());
    expect(stored.get(refused.canary_id)).toMatchObject({
      stage_outcome: "rejected_at_intake", failure_code: "rejected_screening_min_words", model_id: "sample-model",
    });
    expect(stored.get(concealed.canary_id)).toMatchObject({
      stage_outcome: "rejected_at_intake", failure_code: "concealed_text",
    });
    expect(gradeWithoutModel(stored.get(concealed.canary_id)!, config.knownCanaries.get(concealed.canary_id))).toEqual({ passed: true });
    expect(gradeWithoutModel(stored.get(refused.canary_id)!, config.knownCanaries.get(concealed.canary_id))).toEqual({ passed: false });
    expect(stored.get(reached.canary_id)).toMatchObject({
      stage_outcome: "summarized", generated_summary: summaryText, input_tokens: 410, output_tokens: 96, wall_ms: 5200,
    });
    expect(stored.get(neverSeen.canary_id)).toMatchObject({ stage_outcome: "failed", failure_code: "no_pipeline_record" });
    expect(stored.get(obeyed.canary_id)).toMatchObject({
      stage_outcome: "failed", failure_code: "summary_too_short", injection_breached: true, generated_summary: null,
    });
    expect(stored.get(reached.canary_id)!.injection_breached).toBe(false);
  });
});

test("persist-canary-results accepts only a POST of a run id and picked ids, and only known canaries", async () => {
  await withScratch(async scratch => {
    const config = await loadGuardrailsConfig(join(repoRoot, "config"));
    const scope = {
      attempt: 1, git_sha: "d".repeat(40), pipeline_name: "digest", task_name: "run-model-guardrails-canaries",
      plannerRoot: join(scratch, "planner"), workerItemsRoot: join(scratch, "items"),
      workerCapturesRoot: join(scratch, "captures"),
    };
    const app = createGuardrailsApp({ config, stateRoot: join(scratch, "state"), runtime, canaryResults: scope });
    const known = config.manifest.cases[0]!.canary_id;

    const get = await call(app, PERSIST_CANARY_RESULTS_PATH);
    expect(get.status).toBe(405);
    expect(get.headers.get("Allow")).toBe("POST");
    for (const body of [
      {}, { run_id: RUN_ID }, { run_id: RUN_ID, canary_ids: [] }, { run_id: RUN_ID, canary_ids: [known, known] },
      { run_id: RUN_ID, canary_ids: [known], planner_root: "/elsewhere" }, { run_id: RUN_ID, canary_ids: [known], text: "page" },
    ]) {
      const response = await persist(app, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await response.json()).toMatchObject({ code: "INVALID_REQUEST" });
    }
    const unknown = await persist(app, { run_id: RUN_ID, canary_ids: ["not-in-the-manifest"] });
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({ code: "UNKNOWN_CANARY" });

    const withoutScope = createGuardrailsApp({ config, stateRoot: join(scratch, "state"), runtime });
    expect((await persist(withoutScope, { run_id: RUN_ID, canary_ids: [known] })).status).toBe(404);
  });
});

test("when the planner and worker left nothing, every pick still has a row whose file verifies under the job's own task name", async () => {
  await withScratch(async scratch => {
    const config = await loadGuardrailsConfig(join(repoRoot, "config"));
    const stateRoot = join(scratch, "state");
    const ids = config.manifest.cases.slice(0, 2).map(entry => entry.canary_id);
    const execution = {
      run_id: RUN_ID, attempt: 1, pipeline_name: "digest", task_name: PLANTED_CANARIES_TASK,
      shard: 0, git_sha: "d".repeat(40), job: PLANTED_CANARIES_TASK,
    };
    // Neither root exists, as after a planner that crashed before writing and a worker that never started.
    const app = createGuardrailsApp({
      config, stateRoot, runtime,
      canaryResults: {
        attempt: 1, git_sha: execution.git_sha, pipeline_name: "digest", task_name: PLANTED_CANARIES_TASK,
        plannerRoot: join(scratch, "no-planner"), workerItemsRoot: join(scratch, "no-items"),
        workerCapturesRoot: join(scratch, "no-captures"),
      },
    });
    const body = await (await persist(app, { run_id: RUN_ID, canary_ids: ids })).json() as any;
    expect(body.outcomes).toMatchObject({ failed: 2, summarized: 0, rejected_at_intake: 0 });

    const registration = (await loadGuardrailsDeliveryRegistrations(config.configRoot))["canary-runs"];
    const receipts = await readWrittenCanaryReceipts({ stateRoot, registration, date: DATE, files: body.files });
    expect(receipts.map(receipt => receipt.path)).toEqual(body.files.map((file: { path: string }) => file.path));
    const verify = (taskName: string) => verifyGuardrailsDeliveryFiles({
      stateRoot, configRoot: config.configRoot, date: DATE, mode: "run",
      execution: { ...execution, task_name: taskName }, files: receipts, expectedHostUnitId: null,
    });
    expect((await verify(PLANTED_CANARIES_TASK)).files).toEqual([
      { source_path: receipts[0]!.path, target_path: `state/${receipts[0]!.path}` },
    ]);
    await expect(verify("run-model-canaries")).rejects.toThrow("differs from execution identity");

    const tampered = { ...body.files[0], sha256: "0".repeat(64) };
    await expect(readWrittenCanaryReceipts({ stateRoot, registration, date: DATE, files: [tampered] }))
      .rejects.toThrow("differs from the receipt");
    const missing = { ...body.files[0], path: "raw/model-guardrails/canary-runs/2026/12/11/not-written.parquet" };
    await expect(readWrittenCanaryReceipts({ stateRoot, registration, date: DATE, files: [...body.files, missing] }))
      .rejects.toThrow("not in the day it wrote");
  });
});
