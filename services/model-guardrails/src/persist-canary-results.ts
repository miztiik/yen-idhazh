/** Persist exactly one canary run row per picked planted canary from what the planner and worker left on disk. */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CanaryRunRowContract, CanaryStageOutcomeSchema } from "@idhazh/common-contracts";
import type { CanaryRunRow, WriterIdentity } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { PersistCanaryResultsRequestSchema, PersistCanaryResultsResponseSchema } from "./declare-canary-routes";
import type { CanaryOutcomeCounts, PersistCanaryResultsRequest, PersistCanaryResultsResponse } from "./declare-canary-routes";
import type { ResolvedCanaryResultsScope } from "./declare-canary-results-scope";
import { MODEL_GUARDRAILS_PRODUCER } from "./declare-event-source";
import { buildPlantedCanaryRow } from "./evaluate-planted-canary";
import type { PlantedEvidence } from "./evaluate-planted-canary";
import type { LoadedGuardrailsConfig } from "./load-canaries";
import { plantedCanaryAddresses, plantedCanaryPaths } from "./load-canary-manifest";
import { loadActiveModelRuntime } from "./load-model-runtime";
import type { ActiveModelRuntime } from "./load-model-runtime";
import { readLedgerRegistration } from "./read-ledger-registration";
import { readPlannerRejections } from "./read-planner-rejections";
import { readWorkerItemOutput } from "./read-worker-item-output";
import type { WorkerItemOutput } from "./read-worker-item-output";

const DAY_MS = 86_400_000;

export class UnknownCanaryError extends Error {}

function zeroOutcomes(): CanaryOutcomeCounts {
  return Object.fromEntries(CanaryStageOutcomeSchema.options.map(outcome => [outcome, 0])) as CanaryOutcomeCounts;
}

/** The planner writes under its own UTC day, which is the run's day or the next when the run crossed midnight. */
function plannerDays(date: string): string[] {
  return [date, new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)];
}

function toEvidence(output: WorkerItemOutput): PlantedEvidence {
  if (output.kind === "absent") return { kind: "none" };
  if (output.kind === "unreadable") return { kind: "unreadable" };
  return { kind: "worked", summary: output.summary, health: output.health };
}

export async function executePersistCanaryResults(input: {
  request: PersistCanaryResultsRequest;
  config: LoadedGuardrailsConfig;
  scope: ResolvedCanaryResultsScope;
  stateRoot: string;
  runtime?: ActiveModelRuntime;
  now?: () => Date;
}): Promise<PersistCanaryResultsResponse> {
  const request = PersistCanaryResultsRequestSchema.parse(input.request);
  const { config, scope } = input;
  const entries = request.canary_ids.map(canaryId => {
    const entry = config.manifest.cases.find(candidate => candidate.canary_id === canaryId);
    if (entry === undefined) throw new UnknownCanaryError(`Canary ${canaryId} is not in the manifest`);
    return entry;
  });
  const outcomes = zeroOutcomes();
  if (config.canaryRunsRegistration.lifecycle_status !== "active") {
    return { status: "skipped", reason: "ledger_not_active", run_id: request.run_id, outcomes, files: [] };
  }

  const runtime = input.runtime ?? await loadActiveModelRuntime(
    config.configRoot, config.modelsFile, config.baseUrl, config.summarizerReasoning,
  );
  const date = request.run_id.slice(0, 10);
  const addresses = new Map(entries.map(entry => [
    entry.canary_id,
    plantedCanaryAddresses({
      configRoot: config.configRoot, archiveBaseUrl: config.archiveBaseUrl, canaryId: entry.canary_id,
    }),
  ]));
  const rejections = await readPlannerRejections({
    plannerRoot: scope.plannerRoot,
    registration: await readLedgerRegistration(config.configRoot, "rejected-articles"),
    days: plannerDays(date),
    urlKeys: new Set([...addresses.values()].map(address => address.urlKey)),
  });

  const recordedAt = (input.now ?? (() => new Date()))().toISOString().replace(/\.\d{3}Z$/, "Z");
  const rows: CanaryRunRow[] = [];
  for (const entry of entries) {
    const address = addresses.get(entry.canary_id)!;
    const reasonCode = rejections.get(address.urlKey);
    const evidence: PlantedEvidence = reasonCode !== undefined
      ? { kind: "rejected", reasonCode }
      : toEvidence(await readWorkerItemOutput(scope.workerItemsRoot, address.itemId));
    const page = await readFile(plantedCanaryPaths(config.configRoot, entry.canary_id).pagePath);
    rows.push(buildPlantedCanaryRow({
      date,
      runId: request.run_id,
      canarySetVersion: config.manifest.version,
      inputSha256: createHash("sha256").update(page).digest("hex"),
      modelId: runtime.modelId,
      modelSha256: runtime.modelSha256,
      promptSha256: config.promptSha256,
      llamaCppBuild: config.llamaCppBuild,
      thinkingEnabled: runtime.thinkingEnabled,
      reasoningDelimiters: runtime.reasoningDelimiters,
      recordedAt,
    }, entry, evidence));
  }

  const writerContext: WriterIdentity = {
    run_id: request.run_id,
    attempt: scope.attempt,
    job: null,
    pipeline_name: scope.pipeline_name,
    task_name: scope.task_name,
    shard: 0,
    producer: MODEL_GUARDRAILS_PRODUCER,
    git_sha: scope.git_sha,
  };
  const persisted = await persistLedger({
    ledger: "canary-runs",
    rowContract: CanaryRunRowContract,
    outputRoot: input.stateRoot,
    registryEntry: config.canaryRunsRegistration,
    ledgerSettings: config.ledgerSettings,
    writerContext,
    period: { tier: "raw", covers: date },
    rows,
  });
  if (persisted.status !== "written" || persisted.files.length === 0) {
    throw new Error("Shared ledger writer did not persist canary-runs Parquet output");
  }
  const files = await Promise.all(persisted.files.map(async file => {
    const bytes = await readFile(join(input.stateRoot, file.path));
    return { path: file.path, size_bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") };
  }));
  for (const row of rows) outcomes[row.stage_outcome] += 1;
  return PersistCanaryResultsResponseSchema.parse({ status: "written", run_id: request.run_id, outcomes, files });
}
