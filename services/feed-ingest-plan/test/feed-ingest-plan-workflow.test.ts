/** Do planner input, history, delivery and report boundaries preserve their contracts? */
import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import {
  COMPACT_INDEX_VERSION, CompactIndexSchema,
  FeedHealthStateRowContract, FeedHealthStateRowSchema, PUBLICATION_INVENTORY_VERSION,
} from "../../../packages/common-contracts/src/index";
import { persistLedger } from "../../../packages/ledger-file-writer/src/index";
import { plannerRecordings } from "../../../packages/ledger-file-writer/test/planner-recordings";
import { ServiceSettingsSchema } from "../src/config/service-settings";
import { readPlannerParquet } from "../src/read-ledger-history/read-planner-parquet";
import { LedgerHistoryReadError } from "@idhazh/ledger-file-writer";
import { resolveHealthDays } from "../src/read-ledger-history/resolve-health-days";
import { preparePlannerWorkflow, readWorkflowRequest } from "../scripts/feed-ingest-plan-workflow-inputs";
import { restorePlannerStartup } from "../scripts/restore-planner-startup";
import { source } from "./harvest-recordings";
import { recordedPlannerProcess } from "./planner-process-recordings";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("workflow preparation, supervised missing-history refusal, reports and output identity work without Git", async () => {
  const fixture = await recordedPlannerProcess();
  try {
    await copyFile(new URL("../../../config/host-fingerprints.json", import.meta.url),
      join(fixture.directory, "config", "host-fingerprints.json"));
    await writeFile(join(fixture.directory, "config", "sources.json"),
      JSON.stringify({ feeds: [], retired: [], publishers: [] }));
    const selected = await Bun.file(join(fixture.directory, "config", "idhazh.json")).json();
    selected.observability.host_fingerprint = true;
    selected.observability.memory_profiling_enabled = true;
    selected.observability.host_fingerprint_placement_enabled = false;
    selected.observability.host_fingerprint_bandwidth_jobs = [];
    await writeFile(join(fixture.directory, "config", "idhazh.json"), JSON.stringify(selected));
    const script = [
      'import assert from "node:assert/strict";',
      'import { join } from "node:path";',
      `import { readWorkflowDeliveryContext } from ${JSON.stringify(new URL("../scripts/feed-ingest-plan-current-files.ts", import.meta.url).href)};`,
      `import { verifyMetadataFile } from ${JSON.stringify(new URL("../scripts/feed-ingest-plan-metadata.ts", import.meta.url).href)};`,
      `import { writeWorkflowReport } from ${JSON.stringify(new URL("../scripts/feed-ingest-plan-report.ts", import.meta.url).href)};`,
      `import { prepareWorkflowArtifacts } from ${JSON.stringify(new URL("../scripts/feed-ingest-plan-artifacts.ts", import.meta.url).href)};`,
      'assert.equal(Bun.which("git"), null);',
      'const controls = JSON.parse(await Bun.stdin.text());',
      `const taskProgram = ${JSON.stringify(`import { runWorkflow } from ${JSON.stringify(new URL("../scripts/run-feed-ingest-plan.ts", import.meta.url).href)}; await runWorkflow(new AbortController().signal, { serverEntry: ${JSON.stringify(fixture.serverEntry)} });`)};`,
      'const task = Bun.spawn([process.execPath, "-e", taskProgram], { cwd: process.cwd(), env: { ...process.env, ...controls.environment }, stdout: "pipe", stderr: "pipe" });',
      'const [output, error, code] = await Promise.all([new Response(task.stdout).text(), new Response(task.stderr).text(), task.exited]);',
      'assert.equal(code, 2, output + error);',
      'const directory = join(controls.environment.RUNNER_TEMP, "feed-ingest-plan");',
      'const result = await Bun.file(join(directory, "response.json")).json();',
      'assert.equal(result.planning_complete, false);',
      'assert.equal(result.status, "failed");',
      'assert.equal(result.failure_code, "HISTORY_WINDOW_UNAVAILABLE");',
      'const outputs = await Bun.file(controls.environment.GITHUB_OUTPUT).text();',
      'assert.match(outputs, /^parsed_articles_artifact<<(\\w+)\\n\\n\\1$/m);',
      'const host = await Bun.file(join(directory, "host-fingerprint.json")).json();',
      'assert.equal(host.host.status, "recorded");',
      'assert.equal(host.host.row.job, "plan-feed-ingestion");',
      'assert.equal(host.host.row.task_name, "plan-feed-ingestion");',
      'const server = await Bun.file(join(directory, "hono-server-planning.json")).json();',
      'assert.equal(server.startup, "ready");',
      'assert.equal(server.shutdown, "stopped");',
      'const taskReceipt = await Bun.file(join(directory, "task-performance.json")).json();',
      'assert.equal(taskReceipt.status, "written");',
      'assert.equal(taskReceipt.row.pipeline_name, "digest");',
      'assert.equal(taskReceipt.row.task_name, "plan-feed-ingestion");',
      'assert.equal(taskReceipt.row.outcome, "error");',
      'assert(taskReceipt.row.elapsed_ms > 0);',
      'assert.equal(taskReceipt.row.host_unit_id, host.host.files[0].unit_id);',
      'if (process.platform === "linux") {',
      '  const machine = await Bun.file(join(directory, "hono-server-machine.json")).json();',
      '  const profile = machine.reported_profiles[0];',
      '  assert.equal(profile.processes.worker.closing.pid, server.pid);',
      '  assert.notEqual(taskReceipt.row.worker_cpu_time_ms, null);',
      '  assert(taskReceipt.row.worker_rss_peak_kib > 0);',
      '} else {',
      '  assert.equal(taskReceipt.row.worker_cpu_time_ms, null);',
      '  assert.equal(taskReceipt.row.worker_rss_peak_kib, null);',
      '}',
      'const input = { root: process.cwd(), directory, runNumber: controls.environment.GITHUB_RUN_ID, attempt: 3, gitSha: controls.environment.GITHUB_SHA, job: controls.environment.GITHUB_JOB, summaryPath: join(directory, "job-summary.md") };',
      'const context = await readWorkflowDeliveryContext(input);',
      'assert.equal(context.identity.git_sha, input.gitSha);',
      'const file = await verifyMetadataFile(join(directory, "state"), host.host.files[0].path, context.registrations, context.identity);',
      'assert.equal(file.envelope.identity.job, "plan-feed-ingestion");',
      'assert.equal(file.envelope.identity.task_name, "plan-feed-ingestion");',
      'const taskFile = await verifyMetadataFile(join(directory, "state"), taskReceipt.files[0].path, context.registrations, context.identity);',
      'assert.equal(taskFile.envelope.identity.task_name, "plan-feed-ingestion");',
      'assert(outputs.includes(taskReceipt.files[0].path));',
      'await assert.rejects(readWorkflowDeliveryContext({ ...input, gitSha: "b".repeat(40) }));',
      'await writeWorkflowReport(input);',
      'const artifacts = await prepareWorkflowArtifacts(input);',
      'assert.equal(artifacts.artifact_directory, "artifacts");',
      'assert.equal(Bun.which("git"), null);',
      'console.log(JSON.stringify({ git_unavailable: true, startup_and_http: true, fingerprint_http: true, missing_history_refused: true, supplied_identity: true, report_and_artifacts: true }));',
    ].join("\n");
    const child = Bun.spawn([process.execPath, "-e", script], {
      cwd: fixture.directory, env: { ...process.env, PATH: "", Path: "" },
      stdin: new Blob([JSON.stringify({
        environment: {
          RUNNER_TEMP: join(fixture.directory, "runner"),
          GITHUB_OUTPUT: join(fixture.directory, "workflow-outputs"),
          GITHUB_RUN_ID: "700", GITHUB_RUN_ATTEMPT: "3", GITHUB_SHA: fixture.runtime.git_sha, GITHUB_JOB: "plan-feed-ingestion",
          PERSIST_ARTICLE_TEXT: "true",
        },
      })]),
      stdout: "pipe", stderr: "pipe",
    });
    const [output, error, status] = await Promise.all([
      new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
    ]);
    expect(status, error).toBe(0);
    const result = output.trim().split("\n").at(-1);
    if (result === undefined) throw new Error("The workflow boundary child returned no oracle result");
    expect(JSON.parse(result)).toEqual({
      git_unavailable: true, startup_and_http: true, fingerprint_http: true, missing_history_refused: true,
      supplied_identity: true, report_and_artifacts: true,
    });
  } finally { await fixture.close(); }
});

test("workflow preparation validates dispatch data and requires execution controls before loading files", async () => {
  expect(readWorkflowRequest({ ARTICLE_LIMIT: "", SHARDS: "  " })).toEqual({ request: {}, policy_overrides: {} });
  expect(readWorkflowRequest({
    ARTICLE_LIMIT: "5", SHARDS: "2", PARTITION_STRATEGY: "round-robin",
  })).toEqual({ request: { article_limit: 5, shards: 2, partition_strategy: "round-robin" }, policy_overrides: {} });
  expect(() => readWorkflowRequest({ ARTICLE_LIMIT: "0" })).toThrow();
  expect(() => readWorkflowRequest({ PARTITION_STRATEGY: "unknown" })).toThrow();
  expect(() => readWorkflowRequest({ PERSIST_ARTICLE_TEXT: "1" })).toThrow();
  expect(readWorkflowRequest({ FRESHNESS_HOURS: "12" })).toEqual({ request: {}, policy_overrides: {} });
  await expect(preparePlannerWorkflow(root, {})).rejects.toThrow("Workflow execution controls are missing");
  const missingRoot = join(root, "unavailable-workflow-fixture");
  const controls = { RUNNER_TEMP: missingRoot, GITHUB_OUTPUT: join(missingRoot, "outputs"),
    GITHUB_RUN_ID: "700", GITHUB_RUN_ATTEMPT: "3", GITHUB_SHA: "a".repeat(40) };
  for (const job of [undefined, "plan/typescript"]) {
    await expect(preparePlannerWorkflow(missingRoot, { ...controls, GITHUB_JOB: job }))
      .rejects.toMatchObject({ issues: [{ path: ["GITHUB_JOB"] }] });
  }
});

test("a workflow-named sources file replaces config/sources.json for the invocation and its child; a bad one fails by name", async () => {
  const directory = await mkdtemp(join(tmpdir(), "planner-sources-file-"));
  try {
    await mkdir(join(directory, "config"));
    for (const name of ["feed-ingest-plan-service.json", "feed-ingest-plan.json", "idhazh.json", "ledgers.json", "sources.json"]) {
      await copyFile(join(root, "config", name), join(directory, "config", name));
    }
    const named = ["canary-one", "canary-two"];
    await writeFile(join(directory, "named-sources.json"), JSON.stringify({
      feeds: named.map(id => source({ id, url: `https://canary.example/${id}.xml` })),
    }));
    await writeFile(join(directory, "invalid-sources.json"), JSON.stringify({ feeds: [source({ weight: 2 })] }));
    const controls = {
      RUNNER_TEMP: join(directory, "runner"), GITHUB_OUTPUT: join(directory, "outputs"),
      GITHUB_RUN_ID: "700", GITHUB_RUN_ATTEMPT: "3", GITHUB_SHA: "a".repeat(40),
      GITHUB_JOB: "run-model-guardrails-canaries",
    };
    const prepared = await preparePlannerWorkflow(directory, { ...controls, SOURCES_FILE: "named-sources.json" });
    expect(prepared.identity.job).toBe("run-model-guardrails-canaries");
    expect(prepared.inputs.harvest.sources.map(feed => feed.id)).toEqual(named);
    const child = await restorePlannerStartup(prepared.startup, directory);
    expect(child.inputs.harvest.sources.map(feed => feed.id)).toEqual(named);
    const authored = await Bun.file(join(directory, "config", "sources.json")).json();
    const unchanged = await preparePlannerWorkflow(directory, controls);
    expect(unchanged.request.article_limit).toBeUndefined();
    expect(unchanged.inputs.harvest.config.curate_articles.article_limit).toBe(100);
    const larger = await preparePlannerWorkflow(directory, {
      ...controls, ARTICLE_LIMIT: "101", BOUND_DIGEST_WORK: "true",
    });
    expect(larger.request.article_limit).toBe(101);
    expect(unchanged.inputs.harvest.sources).toHaveLength(authored.feeds.length);
    for (const file of ["absent-sources.json", "invalid-sources.json"]) {
      await expect(preparePlannerWorkflow(directory, { ...controls, SOURCES_FILE: file }))
        .rejects.toThrow(`SOURCES_FILE ${file} is missing or is not a valid sources file`);
    }
    for (const unsafe of ["", "../outside.json", "/outside.json"]) {
      await expect(preparePlannerWorkflow(directory, { ...controls, SOURCES_FILE: unsafe })).rejects.toMatchObject({
        issues: expect.arrayContaining([expect.objectContaining({ path: ["SOURCES_FILE"] })]),
      });
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("planner configuration refuses retired acquisition controls", async () => {
  const settings = ServiceSettingsSchema.parse(await Bun.file(join(root, "config", "feed-ingest-plan-service.json")).json());
  expect(ServiceSettingsSchema.safeParse({
    ...settings, inputs: { ...settings.inputs, digest_root: "frontend/public/digest" },
  }).success).toBe(false);
});

test("planner settings reject the shared supervision authority", async () => {
  const settings = ServiceSettingsSchema.parse(await Bun.file(join(root, "config", "feed-ingest-plan-service.json")).json());
  const server = await loadHonoSettings(root, "planning");
  expect(ServiceSettingsSchema.safeParse({ ...settings, supervision: server.supervision }).success).toBe(false);
});

test("bounded health history preserves covered-day membership", async () => {
  const directory = await mkdtemp(join(tmpdir(), "planner-history-"));
  try {
    const registration = { name: "feed-health-state", family: "feed-ingest-plan", prefix: ["feed-ingest-plan", "feed-health-state"],
      grain: "raw-and-compact" as const, lifecycle_status: "active" as const };
    const ledgerSettings = { format: "parquet" as const, compression_raw: "snappy" as const, compression_compact: "zstd" as const };
    const entries: { root: string; path: string; bytes: number; items: number }[] = [];
    let monthPath = "";
    for (const day of ["2024-01-01", "2026-01-01"]) {
      const row = FeedHealthStateRowSchema.parse(plannerRecordings(day).find(value => value.name === "feed-health-state")!.row);
      const raw = await persistLedger({ ledger: registration.name, rowContract: FeedHealthStateRowContract,
        rows: [row], outputRoot: join(directory, "state"), registryEntry: registration, ledgerSettings,
        period: { tier: "raw", covers: day }, updatedAt: row.checked_at! });
      entries.push({ root: "state", path: raw.files[0]!.path, bytes: (await stat(join(directory, "state", raw.files[0]!.path))).size, items: 1 });
      if (day === "2024-01-01") {
        const monthly = await persistLedger({ ledger: registration.name, rowContract: FeedHealthStateRowContract,
          rows: [row], outputRoot: join(directory, "state"), registryEntry: registration, ledgerSettings,
          period: { tier: "compact", period: "monthly", covers: "2024-01", builtFrom: 1 }, updatedAt: row.checked_at! });
        monthPath = `state/${monthly.files[0]!.path}`;
        const index = join(directory, "state", "compact", ...registration.prefix, "index", "monthly.json");
        await mkdir(dirname(index), { recursive: true });
        await writeFile(index, JSON.stringify(CompactIndexSchema.parse({
          version: COMPACT_INDEX_VERSION, ledger: registration.name, period: "monthly", coverage: [],
          entries: [{ covers: "2024-01", rows: 1, bytes: (await stat(join(directory, monthPath))).size }],
        })));
      }
    }
    await mkdir(join(directory, "frontend", "public"), { recursive: true });
    await writeFile(join(directory, "frontend", "public", "publication.json"), JSON.stringify({ version: PUBLICATION_INVENTORY_VERSION, entries }));
    const stage = () => resolveHealthDays({
      ledger: "feed-health-state", prefix: registration.prefix, now: "2026-01-01T23:59:59Z",
      health_window_days: 2, request_report_closed_days: 7, period_limit: 3, authored: [],
      raw_files: async day => entries.filter(entry => entry.path.includes(`/${day.replaceAll("-", "/")}/`))
        .map(entry => `state/${entry.path}`),
      read: async path => {
        const file = Bun.file(join(directory, path));
        return await file.exists() ? file.json() : undefined;
      },
      read_period: async path => (await readPlannerParquet(join(directory, path), "feed-health-state", FeedHealthStateRowContract)).rows,
    });
    const first = await stage();
    expect(first.represented_days).toEqual(["2024-01-31", "2026-01-01"]);
    expect(first.files).toContain(monthPath);
    expect(first.files).not.toContain(`state/${entries[0]!.path}`);
    await writeFile(join(directory, monthPath), "invalid Parquet");
    const partial = await stage();
    expect(partial.notices).toContain("health_period_refused:2024-01");
    expect(partial.represented_days).toEqual(["2024-01-31", "2026-01-01"]);
    expect(partial.represented_days).toContain("2026-01-01");
    const inertIndex = join(directory, "state", "raw", ...registration.prefix, "2026", "01", "01", "index.json");
    await writeFile(inertIndex, JSON.stringify({ invalid: true }));
    expect((await stage()).notices).not.toContain("health_index_refused:2026-01-01");
    await expect(resolveHealthDays({
      ledger: "feed-health-state", prefix: registration.prefix, now: "2026-01-01T23:59:59Z",
      health_window_days: 2, request_report_closed_days: 7, period_limit: 3, authored: [],
      raw_files: async () => [],
      read: async () => { throw new TypeError("Unexpected implementation failure"); },
      read_period: async () => { throw new LedgerHistoryReadError("Not reached"); },
    })).rejects.toThrow("Unexpected implementation failure");
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("older raw health files that compaction left in place are not a history gap", async () => {
  const result = await resolveHealthDays({
    ledger: "feed-health-state", prefix: ["feed-ingest-plan", "feed-health-state"], now: "2026-12-29T12:00:00Z",
    health_window_days: 14, request_report_closed_days: 2, period_limit: 3, authored: [],
    raw_files: async day => day === "2026-12-27"
      ? ["state/raw/feed-ingest-plan/feed-health-state/2026/12/27/00000000-0000-8000-8000-000000000001.parquet"] : [],
    read: async path => path.endsWith("/index/daily.json")
      ? { version: COMPACT_INDEX_VERSION, ledger: "feed-health-state", period: "daily", entries: [],
        coverage: [{ covers: "2026-12-27", state: "empty", set_aside: 8 }] }
      : undefined,
    read_period: async () => [],
  });
  expect(result.represented_days).toContain("2026-12-27");
  expect(result.notices).not.toContain("health_coverage_gap");
});

test("hostile dispatch strings fail in the actual adapter before loading inputs or making requests", async () => {
  const child = Bun.spawn([process.execPath, join(root, "services", "feed-ingest-plan", "scripts", "run-feed-ingest-plan.ts")], {
    cwd: root, stdout: "pipe", stderr: "pipe",
    env: { ...Bun.env, ARTICLE_LIMIT: '24; throw new Error("injected")', SHARDS: "", PARTITION_STRATEGY: "" },
  });
  const [output, errors] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  expect(await child.exited).toBe(2);
  expect(output).toBe("");
  expect(JSON.parse(errors)).toMatchObject({ event: "planner_workflow_failed", code: "INVALID_INPUT",
    failure: { error_type: "ZodError", safe_cause: "invalid-input" } });
  expect(errors).not.toContain("injected");
});
