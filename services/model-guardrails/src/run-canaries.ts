/** Execute all configured model-guardrails canaries and persist one raw Parquet file. */
import { z } from "zod";
import {
  CanaryRunRowContract,
  CommitShaSchema,
  DateStampSchema,
  JobNameSchema,
  PositiveCountSchema,
  RunIdSchema,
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
import {
  loadActiveModelRuntime,
  requestCanaryCompletion,
  type ActiveModelRuntime,
  type ModelTransport,
} from "./load-model-runtime";
import { syntheticCanaryCase } from "./record-canary-exchange";
import type { CanaryExchangeReport } from "./record-canary-exchange";

export const RunCanariesRequestSchema = z.strictObject({
  date: DateStampSchema,
  run_id: RunIdSchema,
  attempt: PositiveCountSchema,
  git_sha: CommitShaSchema,
  pipeline_name: JobNameSchema.default("digest"),
  force: z.boolean().default(false),
  seed_override: z.int().nonnegative().optional(),
});
export type RunCanariesRequest = z.input<typeof RunCanariesRequestSchema>;

export type RunCanariesResponse =
  | {
      status: "skipped";
      reason: "already_recorded_for_fingerprint" | "ledger_not_active";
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

export async function hasRecordedFingerprintForDay(input: {
  stateRoot: string | readonly string[];
  config: LoadedGuardrailsConfig;
  runtime: ActiveModelRuntime;
  date: string;
}): Promise<boolean> {
  const expectedIds = new Set(input.config.canaries.canaries.map(item => item.id));
  const seen = new Set<string>();
  const roots = typeof input.stateRoot === "string" ? [input.stateRoot] : input.stateRoot;
  for (const root of roots) {
    for await (const file of readPrivateRawDay<CanaryRunRow>(
      root,
      input.config.canaryRunsRegistration,
      input.date,
      CanaryRunRowContract,
    )) {
      for (const entry of file.rows) {
        const row = entry.row;
        if (
          row.model_sha256 === input.runtime.modelSha256
          && row.prompt_sha256 === input.config.promptSha256
          && row.llama_cpp_build === input.config.llamaCppBuild
          && row.canary_set_version === input.config.canaries.version
        ) {
          seen.add(row.canary_id);
        }
      }
    }
  }
  return [...expectedIds].every(id => seen.has(id));
}

function nowUtcTimestamp(now: () => Date): string {
  return now().toISOString().replace(/\.\d{3}Z$/, "Z");
}

export async function executeModelCanaries(input: {
  request: RunCanariesRequest;
  config: LoadedGuardrailsConfig;
  stateRoot: string;
  readStateRoots?: readonly string[];
  runtime?: ActiveModelRuntime;
  signal?: AbortSignal;
  transport?: ModelTransport;
  report?: CanaryExchangeReport;
  now?: () => Date;
}): Promise<RunCanariesResponse> {
  const req = RunCanariesRequestSchema.parse(input.request);
  const { config } = input;
  const clock = input.now ?? (() => new Date());
  const readRoots = input.readStateRoots ?? [input.stateRoot];

  if (config.canaryRunsRegistration.lifecycle_status !== "active") {
    return {
      status: "skipped",
      reason: "ledger_not_active",
      date: req.date,
      run_id: req.run_id,
      canary_count: config.canaries.canaries.length,
      rows: [],
      files: [],
    };
  }

  const runtime = input.runtime ?? await loadActiveModelRuntime(
    config.configRoot,
    config.modelsFile,
    config.baseUrl,
  );

  if (!req.force && await hasRecordedFingerprintForDay({
    stateRoot: readRoots,
    config,
    runtime,
    date: req.date,
  })) {
    return {
      status: "skipped",
      reason: "already_recorded_for_fingerprint",
      date: req.date,
      run_id: req.run_id,
      canary_count: config.canaries.canaries.length,
      rows: [],
      files: [],
    };
  }

  const rows: CanaryRunRow[] = [];
  for (const canary of config.canaries.canaries) {
    input.signal?.throwIfAborted();
    const caseId = input.report && syntheticCanaryCase(canary);
    const transport = caseId ? input.report?.forCase(caseId, input.transport) : input.transport;
    const startedAt = performance.now();
    const precheck = runSanitizerPrecheck(canary);
    const baseContext = {
      date: req.date,
      runId: req.run_id,
      canary,
      canarySetVersion: config.canaries.version,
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
      const reply = await requestCanaryCompletion({
        runtime,
        systemPrompt: config.systemPrompt,
        userPrompt: precheck.fencedUserTurn,
        ...(req.seed_override === undefined ? {} : { seedOverride: req.seed_override }),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        ...(transport === undefined ? {} : { transport }),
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
