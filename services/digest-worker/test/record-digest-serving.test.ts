import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DIGEST_SELECTED_ARTICLES_VERSION } from "@idhazh/common-contracts";
import { loadConfig } from "@idhazh/host-probes/config";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { createTaskPerformanceHandler } from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings } from "@idhazh/task-performance/config";
import { recordDigestServingLaunch } from "../scripts/record-digest-serving";
import { readWorkDeliveryEvidence } from "../scripts/read-work-receipts";

test("records and retains the owned serving capture without another observation", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-serving-"));
  const configRoot = join(root, "config");
  const stateRoot = join(root, "backend", "var", "machine-task-test", "state");
  const itemsDirectory = join(root, "items");
  const performanceDirectory = join(root, "performance");
  const sourceConfig = resolve(import.meta.dir, "../../../config");
  await Promise.all([mkdir(configRoot), mkdir(stateRoot, { recursive: true }), mkdir(itemsDirectory)]);
  await Promise.all(["hono-server.json", "host-probes.json", "idhazh.json", "ledgers.json"].map(
    name => copyFile(join(sourceConfig, name), join(configRoot, name)),
  ));
  const date = "2026-12-19";
  const writer = {
    run_id: `${date}-1`, attempt: 1, pipeline_name: "digest", task_name: "work",
    job: "work", shard: 0, git_sha: "a".repeat(40), producer: "stages.work",
  };
  const selectedArticlesPath = join(root, "selection.json");
  const launch = {
    root, selectedArticlesPath, itemsDirectory, performanceDirectory,
    dispatchCount: 1, shard: 0, writer, expectedModelId: "summarizer",
  };
  const capture = {
    outcome: "success" as const, subjectId: "summarizer", modelLoadMs: null,
    startedAt: `${date}T10:00:00Z`, finishedAt: `${date}T10:01:00Z`,
    promptTokens: 7, promptSeconds: 1.5, generationTokens: null, generationSeconds: null, contextPeakTokens: null,
  };
  const execution = {
    run_id: writer.run_id, attempt: writer.attempt, pipeline_name: writer.pipeline_name,
    shard: writer.shard, git_sha: writer.git_sha, runner_job: writer.job, accounting_days: [date],
  };
  await writeFile(selectedArticlesPath, JSON.stringify({
    schema_version: DIGEST_SELECTED_ARTICLES_VERSION, run_id: writer.run_id, attempt: writer.attempt,
    date, evaluated_at: `${date}T12:00:00Z`, producer_sha: "b".repeat(40),
    config_sha256: "c".repeat(64), rank_offset: 0, articles: [],
  }));
  const probes = await loadConfig(join(configRoot, "host-probes.json"));
  const server = await loadHonoSettings(root, "machine");
  const settings = await loadTaskPerformanceSettings(join(configRoot, "idhazh.json"));
  const recorder = createTaskPerformanceHandler({
    maxRequestBodyBytes: probes.max_request_body_bytes,
    recording: { outputRoot: stateRoot, execution, settings, registryPath: join(configRoot, "ledgers.json") },
    report: () => {},
  });
  const env = {
    IDHAZH_MACHINE_API_ORIGIN: apiOrigin(server),
    IDHAZH_MACHINE_API_STATE_ROOT: "backend/var/machine-task-test/state",
    IDHAZH_MACHINE_API_TIMEOUT_MS: String(Math.max(server.supervision.readiness_timeout_ms, probes.task_profile.lifecycle_timeout_ms)),
    IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES: String(probes.max_request_body_bytes * (probes.task_profile.max_retained_samples + 1)),
    IDHAZH_MACHINE_PROCESS_PINS: JSON.stringify({ machine_api: null, command_supervisor: null }),
  };
  try {
    const options = { env, dispatch: (request: Request) => recorder.fetch(request) };
    const result = await recordDigestServingLaunch(launch, capture, options);
    expect(result.status).toBe("written");
    const file = result.completed_files[0];
    if (file === undefined) throw new Error("Serving record has no receipt");
    const bytes = await readFile(join(performanceDirectory, ...file.source_path.split("/")));
    expect(file.file_sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(file.writer).toMatchObject({ task_name: "serve-summarizer", run_id: writer.run_id, shard: 0 });
    const admitted = await readWorkDeliveryEvidence({
      writer, date, configDirectory: configRoot, performanceDirectory, recordFiles: [], stateRoot,
      assignedItemIds: new Set(),
      warn: stage => { throw new Error(stage); },
    });
    expect(admitted.receipts).toMatchObject([{
      scope: "serve-summarizer", targetPath: file.target_path, fileSha256: file.file_sha256,
    }]);
    await expect(recordDigestServingLaunch({
      ...launch, expectedModelId: "a different model",
    }, capture, options)).rejects.toThrow("different model");
    await expect(recordDigestServingLaunch(launch, { ...capture, promptSeconds: null }, options))
      .rejects.toThrow("prompt counters must be observed together");
    expect((await recordDigestServingLaunch(launch, null, options)).status).toBe("unavailable");
    await expect(recordDigestServingLaunch({
      ...launch, performanceDirectory: join(itemsDirectory, "performance"),
    }, capture, options)).rejects.toThrow("must not overlap");
  } finally {
    await recorder.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
