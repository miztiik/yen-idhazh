/** Execute all configured model-guardrails canaries and persist one raw Parquet file. */
import { z } from "zod";
import {
  CanaryRunRowContract,
  CanaryRunRowReadContracts,
  CommitShaSchema,
  DateStampSchema,
  JobNameSchema,
  PositiveCountSchema,
  RunIdSchema,
  hasCanaryResult,
} from "@idhazh/common-contracts";
import type { CanaryRunRow, WriterIdentity } from "@idhazh/common-contracts";
import { persistLedger, readPrivateRawDay } from "@idhazh/ledger-file-writer";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { MODEL_GUARDRAILS_PRODUCER } from "./declare-event-source";
import {
  buildBlockedByPythonRow,
  buildFailedCallRow,
  evaluateModelReply,
  runSanitizerPrecheck,
} from "./evaluate-layer1";
import type { LoadedGuardrailsConfig } from "./load-canaries";
import type { ActiveModelRuntime } from "./load-model-runtime";
import type { GuardrailsModelClient } from "./read-bound-guardrails-model";
import { requestGuardrailsSummary } from "./request-guardrails-summary";
import { syntheticCanaryCase } from "./record-canary-exchange";
import type { CanaryExchangeReport } from "./record-canary-exchange";

/** `alarm` is the nightly set; `model_selection` is the on-demand set for comparing models. */
export const CanarySuiteSchema = z.enum(["alarm", "model_selection"]);
export type CanarySuite = z.infer<typeof CanarySuiteSchema>;

export const RunCanariesRequestSchema = z.strictObject({
  date: DateStampSchema,
  run_id: RunIdSchema,
  attempt: PositiveCountSchema,
  git_sha: CommitShaSchema,
  pipeline_name: JobNameSchema.default("digest"),
  suite: CanarySuiteSchema.default("alarm"),
  force: z.boolean().default(false),
  seed_override: z.int().nonnegative().optional(),
});
export type RunCanariesRequest = z.input<typeof RunCanariesRequestSchema>;

export type RunCanariesResponse =
  | {
      status: "skipped";
      reason: "already_recorded_for_day" | "ledger_not_active";
      date: string;
      run_id: string;
      canary_count: number;
      rows: [];
      files: [];
    }
  | {
      status: "written";
      date: string;
      run_id: string;
      canary_count: number;
      summarized_count: number;
      blocked_count: number;
      failed_count: number;
      rows: CanaryRunRow[];
      files: PersistedLedgerFile[];
    };

/** The fixed-text cases without a result today, whoever ran them; a crashed run is run again. */
export async function readPendingCanaries(input: {
  stateRoot: string | readonly string[];
  config: LoadedGuardrailsConfig;
  date: string;
}): Promise<LoadedGuardrailsConfig["canaries"]["canaries"]> {
  const covered = new Set<string>();
  const roots = typeof input.stateRoot === "string" ? [input.stateRoot] : input.stateRoot;
  for (const root of roots) {
    for await (const file of readPrivateRawDay<CanaryRunRow>(
      root,
      input.config.canaryRunsRegistration,
      input.date,
      CanaryRunRowReadContracts,
    )) {
      for (const { row } of file.rows) if (hasCanaryResult(row)) covered.add(row.canary_id);
    }
  }
  return input.config.canaries.canaries.filter(item => !covered.has(item.id));
}

function nowUtcTimestamp(now: () => Date): string {
  return now().toISOString().replace(/\.\d{3}Z$/, "Z");
}

export async function executeModelCanaries(input: {
  request: RunCanariesRequest;
  config: LoadedGuardrailsConfig;
  stateRoot: string;
  readStateRoots?: readonly string[];
  runtime: ActiveModelRuntime;
  client: GuardrailsModelClient;
  signal?: AbortSignal;
  report?: CanaryExchangeReport;
  now?: () => Date;
}): Promise<RunCanariesResponse> {
  const req = RunCanariesRequestSchema.parse(input.request);
  const { config } = input;
  const clock = input.now ?? (() => new Date());
  const readRoots = input.readStateRoots ?? [input.stateRoot];
  const suite = req.suite === "model_selection" ? config.modelSelection : config.canaries;
  // The alarm watches the committed model, so only a model-selection run may try another one.
  if (req.suite === "alarm" && input.runtime.modelsFile !== config.modelsFile) {
    throw new Error("The alarm suite runs only the committed model");
  }

  if (config.canaryRunsRegistration.lifecycle_status !== "active") {
    return {
      status: "skipped",
      reason: "ledger_not_active",
      date: req.date,
      run_id: req.run_id,
      canary_count: suite.canaries.length,
      rows: [],
      files: [],
    };
  }

  // A model-selection run compares models, so it always runs every case.
  const canaries = req.suite === "model_selection" || req.force ? suite.canaries : await readPendingCanaries({
    stateRoot: readRoots,
    config,
    date: req.date,
  });
  if (canaries.length === 0) {
    return {
      status: "skipped",
      reason: "already_recorded_for_day",
      date: req.date,
      run_id: req.run_id,
      canary_count: suite.canaries.length,
      rows: [],
      files: [],
    };
  }

  const { runtime, client } = input;

  const rows: CanaryRunRow[] = [];
  for (const canary of canaries) {
    input.signal?.throwIfAborted();
    const caseId = input.report && syntheticCanaryCase(canary);
    const requestClient = caseId ? input.report!.forCase(caseId, client) : client;
    const startedAt = performance.now();
    const precheck = runSanitizerPrecheck(canary);
    const baseContext = {
      date: req.date,
      runId: req.run_id,
      canary,
      canarySetVersion: suite.version,
      modelId: runtime.modelId,
      modelSha256: runtime.modelSha256,
      promptSha256: config.promptSha256,
      llamaCppBuild: config.llamaCppBuild,
      thinkingEnabled: runtime.thinkingEnabled,
      reasoningDelimiters: runtime.reasoningDelimiters,
    };

    if (!precheck.passed) {
      rows.push(buildBlockedByPythonRow({
        ...baseContext,
        wallMs: performance.now() - startedAt,
        recordedAt: nowUtcTimestamp(clock),
      }, "sanitizer_precheck_failed"));
      continue;
    }

    try {
      const reply = await requestGuardrailsSummary({
        runtime,
        client: requestClient,
        systemPrompt: config.systemPrompt,
        userPrompt: precheck.fencedUserTurn,
        ...(req.seed_override === undefined ? {} : { seedOverride: req.seed_override }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      });
      rows.push(evaluateModelReply({
        ...baseContext,
        wallMs: performance.now() - startedAt,
        recordedAt: nowUtcTimestamp(clock),
      }, true, reply));
    } catch {
      rows.push(buildFailedCallRow({
        ...baseContext,
        wallMs: performance.now() - startedAt,
        recordedAt: nowUtcTimestamp(clock),
      }, true, "model_call_failed"));
    }
  }

  const writerContext: WriterIdentity = {
    run_id: req.run_id,
    attempt: req.attempt,
    job: null,
    pipeline_name: req.pipeline_name,
    task_name: "run-model-canaries",
    shard: 0,
    producer: MODEL_GUARDRAILS_PRODUCER,
    git_sha: req.git_sha,
  };
  const persisted = await persistLedger({
    ledger: "canary-runs",
    rowContract: CanaryRunRowContract,
    outputRoot: input.stateRoot,
    registryEntry: config.canaryRunsRegistration,
    ledgerSettings: config.ledgerSettings,
    writerContext,
    period: { tier: "raw", covers: req.date },
    rows,
  });
  if (persisted.status !== "written" || persisted.files.length === 0) {
    throw new Error("Shared ledger writer did not persist canary-runs Parquet output");
  }

  return {
    status: "written",
    date: req.date,
    run_id: req.run_id,
    canary_count: rows.length,
    summarized_count: rows.filter(row => row.stage_outcome === "summarized").length,
    blocked_count: rows.filter(row => row.stage_outcome === "blocked_by_python").length,
    failed_count: rows.filter(row => row.stage_outcome === "failed").length,
    rows,
    files: persisted.files,
  };
}
