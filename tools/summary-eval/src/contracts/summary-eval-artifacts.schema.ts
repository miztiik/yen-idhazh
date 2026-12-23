/** Which strict 2026-12-17 contracts describe same-run preparation, generation, phase, and combined evaluation artifacts? */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { HostHardwareRowSchema } from "@idhazh/common-contracts";
import { LlamaRuntimeReleaseSchema, ModelObservationSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { TaskSamplePhaseSchema } from "@idhazh/common-contracts/schemas/task-sample-phase";
import { z } from "zod";
import {
  EvaluateFaithfulnessResultSchema,
  FaithfulnessHealthSchema,
  MillisecondsSchema,
  Uuid4Schema,
} from "./faithfulness-wire.schema";
import type { EvaluateFaithfulnessResult } from "./faithfulness-wire.schema";
import {
  ListenerSettingsSchema,
  SummaryEvaluatorApiHealthSchema,
  UNIEVAL_DIMENSIONS,
  UnievalResultSchema,
} from "./unieval-wire.schema";
import type { UnievalResult } from "./unieval-wire.schema";
import {
  ContextIdentitySchema,
  NonblankTextSchema,
  RelativePosixPathSchema,
} from "./workflow-settings.schema";

export const SUMMARY_EVAL_VERSION = "2026-12-17" as const;
export const OBSERVED_PREPARATION_VERSION = "2026-12-22" as const;

const summaryEvalMeta = {
  version: SUMMARY_EVAL_VERSION,
  readCompatibility: "current_only; disposable same-run artifacts",
  changelog: [
    {
      version: SUMMARY_EVAL_VERSION,
      change: "Migrate summary-eval workflow contracts to TypeScript and bind standalone faithfulness-scorer and UniEval.",
    },
  ],
};

const PositiveInt = z.int().positive();
const Sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const CommitIdSchema = z.string().regex(/^[0-9a-f]{40}$/);
const ModelsFileSchema = z.string().regex(/^models\/[a-z0-9]+(?:[.-][a-z0-9]+)*\.json$/);
const SourceCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/);

export function textSha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export const PhaseNameSchema = z.enum(["generation", "evaluation"]);
export type PhaseName = z.infer<typeof PhaseNameSchema>;

export const ServiceNameSchema = z.enum([
  "api",
  "faithfulness-scorer",
  "unieval",
  "host",
  "llama",
  "caller",
]);
export type ServiceName = z.infer<typeof ServiceNameSchema>;

export const FAILURE_MESSAGES = {
  INPUT_INVALID: "The named dispatch inputs are invalid.",
  INPUT_TOO_LARGE: "The dispatch input exceeds its byte allowance.",
  MODEL_INVALID: "The selected model declaration is invalid.",
  ASSET_FAILED: "The declared native assets could not be prepared.",
  ASSET_AUTH_MISSING: "Preparation requires GITHUB_TOKEN for the pinned runtime lookup.",
  RECEIPT_INVALID: "The saved generation does not match this run, source and model.",
  GENERATION_FAILED: "The summarizer did not return a valid final answer.",
  GENERATION_INCOMPLETE: "The summarizer did not finish its final answer.",
  STARTUP_FAILED: "An owned service did not become ready.",
  STARTUP_IDENTITY_MISMATCH: "Readiness did not match the owned startup identity.",
  CHILD_EXITED: "An owned service exited before its work finished.",
  CHILD_PROTOCOL_FAILED: "An owned service returned invalid control metadata.",
  HEALTH_FAILED: "An owned component health check failed.",
  HTTP_FAILED: "A bounded local HTTP operation failed.",
  RESPONSE_INVALID: "A local response failed native validation.",
  RESPONSE_TOO_LARGE: "A local response exceeded its byte allowance.",
  EVALUATION_FAILED: "The evaluator returned an error HTTP result.",
  SERVICE_STOP_FAILED: "An owned service did not confirm clean shutdown.",
  EVENT_STREAM_FAILED: "An owned diagnostic stream failed validation.",
  HOST_FAILED: "Shared host collection did not complete.",
  REPORT_FAILED: "The workflow report could not be written.",
  TASK_CANCELLED: "The workflow task was cancelled.",
  RESULT_WRITE_FAILED: "A same-run result could not be saved.",
} as const;

export type FailureCode = keyof typeof FAILURE_MESSAGES;

export const FailureCodeSchema = z.enum([
  "INPUT_INVALID",
  "INPUT_TOO_LARGE",
  "MODEL_INVALID",
  "ASSET_FAILED",
  "ASSET_AUTH_MISSING",
  "RECEIPT_INVALID",
  "GENERATION_FAILED",
  "GENERATION_INCOMPLETE",
  "STARTUP_FAILED",
  "STARTUP_IDENTITY_MISMATCH",
  "CHILD_EXITED",
  "CHILD_PROTOCOL_FAILED",
  "HEALTH_FAILED",
  "HTTP_FAILED",
  "RESPONSE_INVALID",
  "RESPONSE_TOO_LARGE",
  "EVALUATION_FAILED",
  "SERVICE_STOP_FAILED",
  "EVENT_STREAM_FAILED",
  "HOST_FAILED",
  "REPORT_FAILED",
  "TASK_CANCELLED",
  "RESULT_WRITE_FAILED",
]);

export const FailurePhaseSchema = z.enum([
  "input",
  "preparation",
  "startup",
  "health",
  "generation",
  "evaluation",
  "host",
  "cleanup",
  "report",
]);
export type FailurePhase = z.infer<typeof FailurePhaseSchema>;

export const PipelineErrorSchema = z.strictObject({
  code: FailureCodeSchema,
  phase: FailurePhaseSchema,
  service: ServiceNameSchema,
  http_status: z.int().min(100).max(599).nullable().default(null),
  message: z.string(),
  source_code: SourceCodeSchema.nullable().default(null),
}).refine(value => value.message === FAILURE_MESSAGES[value.code], {
  path: ["message"],
  message: "A workflow error requires its fixed safe message",
}).meta(summaryEvalMeta);
export type PipelineError = z.infer<typeof PipelineErrorSchema>;

export class WorkflowError extends Error {
  readonly error: PipelineError;

  constructor(
    code: FailureCode,
    phase: FailurePhase,
    service: ServiceName = "caller",
    httpStatus: number | null = null,
    sourceCode: string | null = null,
  ) {
    const message = FAILURE_MESSAGES[code];
    super(message);
    this.name = "WorkflowError";
    this.error = PipelineErrorSchema.parse({
      code,
      phase,
      service,
      http_status: httpStatus,
      message,
      source_code: sourceCode,
    });
  }
}

export const UtcIsoInstantSchema = z.string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/)
  .refine(value => !Number.isNaN(Date.parse(value)), "Invalid UTC instant");

export const RunIdentitySchema = z.strictObject({
  run_id: ContextIdentitySchema,
  attempt: PositiveInt,
  git_sha: CommitIdSchema,
  started_at: UtcIsoInstantSchema,
}).meta(summaryEvalMeta);
export type RunIdentity = z.infer<typeof RunIdentitySchema>;

export const ModelSelectionSchema = z.strictObject({
  models_file: ModelsFileSchema,
  declaration_sha256: Sha256Schema,
  model_id: ContextIdentitySchema,
  repo: NonblankTextSchema,
  revision: CommitIdSchema,
  filename: RelativePosixPathSchema,
  sha256: Sha256Schema,
  quantisation: NonblankTextSchema,
}).meta(summaryEvalMeta);
export type ModelSelection = z.infer<typeof ModelSelectionSchema>;

const PreparedRunFields = z.strictObject({
  run: RunIdentitySchema,
  source_sha256: Sha256Schema,
  reference_summary_sha256: Sha256Schema.nullable(),
  evaluate_relevance: z.boolean(),
  status: z.enum(["pending", "complete", "failed"]),
  errors: z.array(PipelineErrorSchema),
}).superRefine((value, ctx) => {
  if ((value.status === "failed") !== (value.errors.length > 0)) {
    ctx.addIssue({ code: "custom", message: "Failed preparation requires its original safe errors" });
  }
  if (value.errors.some(error => error.phase !== "preparation")) {
    ctx.addIssue({ code: "custom", message: "Preparation errors must identify their own phase" });
  }
});
const LegacyPreparedRunSchema = PreparedRunFields.safeExtend({
  version: z.literal(SUMMARY_EVAL_VERSION),
  selected: ModelSelectionSchema,
});
export const ObservedPreparedRunSchema = PreparedRunFields.safeExtend({
  version: z.literal(OBSERVED_PREPARATION_VERSION),
  selected: ModelSelectionSchema.nullable(),
  model_observation: ModelObservationSchema.nullable(),
  llama_cpp_release: LlamaRuntimeReleaseSchema.nullable(),
}).superRefine(({ selected, model_observation: observed, llama_cpp_release: release, status }, ctx) => {
  if (status === "complete" && (selected === null || observed === null || release === null)) {
    ctx.addIssue({ code: "custom", path: ["model_observation"], message: "Completed preparation requires its model and release observation" });
  }
  if ((selected === null) !== (observed === null)) {
    ctx.addIssue({ code: "custom", path: ["selected"], message: "Model selection and observation must be established together" });
  }
  if (selected !== null && observed !== null) {
    const [weights] = observed.files;
    if (selected.models_file !== observed.models_file || selected.model_id !== observed.model_id
      || selected.declaration_sha256 !== observed.preset_sha256 || selected.sha256 !== weights.content_id.digest
      || selected.revision !== weights.revision || selected.filename !== weights.file || selected.repo !== weights.repo) {
      ctx.addIssue({ code: "custom", path: ["selected"], message: "Prepared model selection differs from the observed weights" });
    }
  }
});
export const CompleteObservedPreparationSchema = ObservedPreparedRunSchema.safeExtend({
  status: z.literal("complete"),
  selected: ModelSelectionSchema,
  model_observation: ModelObservationSchema,
  llama_cpp_release: LlamaRuntimeReleaseSchema,
});
export type CompleteObservedPreparation = z.infer<typeof CompleteObservedPreparationSchema>;
export const PreparedRunSchema = z.discriminatedUnion(
  "version", [LegacyPreparedRunSchema, ObservedPreparedRunSchema],
).meta({
  version: OBSERVED_PREPARATION_VERSION,
  readCompatibility: "Read original and observed same-run preparation; only current serving can use observed model evidence.",
  changelog: [
    { version: OBSERVED_PREPARATION_VERSION, change: "Bind observed model and runtime release before generation." },
    ...summaryEvalMeta.changelog,
  ],
});
export type PreparedRun = z.infer<typeof PreparedRunSchema>;

export const LoadedModelSchema = z.strictObject({
  model_id: ContextIdentitySchema,
  weights_path: RelativePosixPathSchema,
  sha256: Sha256Schema,
  pid: PositiveInt,
}).meta(summaryEvalMeta);
export type LoadedModel = z.infer<typeof LoadedModelSchema>;

export const GeneratedAnswerSchema = z.strictObject({
  title: NonblankTextSchema,
  summary: NonblankTextSchema,
}).meta(summaryEvalMeta);
export type GeneratedAnswer = z.infer<typeof GeneratedAnswerSchema>;

export const GenerationReceiptSchema = z.strictObject({
  version: z.literal(SUMMARY_EVAL_VERSION),
  run: RunIdentitySchema,
  selected: ModelSelectionSchema,
  loaded: LoadedModelSchema.nullable(),
  source_sha256: Sha256Schema,
  reference_summary_sha256: Sha256Schema.nullable(),
  evaluate_relevance: z.boolean(),
  summary_sha256: Sha256Schema.nullable(),
  summary_text: NonblankTextSchema.nullable(),
  status: z.enum(["complete", "failed"]),
  errors: z.array(PipelineErrorSchema),
}).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (value.status === "complete") {
    if (value.loaded === null || value.summary_text === null || value.errors.length > 0) {
      fail("Completed generation requires its loaded model and final answer");
      return;
    }
    if (
      value.loaded.model_id !== value.selected.model_id
      || value.loaded.sha256 !== value.selected.sha256
      || value.loaded.weights_path !== `backend/models/${value.selected.filename}`
      || value.summary_sha256 !== textSha256(value.summary_text)
    ) {
      fail("The generated answer must bind the loaded model and exact bytes");
    }
  } else if (value.summary_text !== null || value.summary_sha256 !== null || value.errors.length === 0) {
    fail("Failed generation has errors and no accepted answer");
  }
}).meta(summaryEvalMeta);
export type GenerationReceipt = z.infer<typeof GenerationReceiptSchema>;

export const HardwareSchema = z.strictObject({
  cpu_model: HostHardwareRowSchema.shape.cpu_model,
  cpu_logical_processors: HostHardwareRowSchema.shape.cpu_logical_processors,
  cpu_physical_cores: HostHardwareRowSchema.shape.cpu_physical_cores,
  machine_memory_total_mib: HostHardwareRowSchema.shape.machine_memory_total_mib,
  status: z.enum(["collected", "disabled", "failed"]),
  unavailable: z.record(z.string(), z.string()),
  reason: z.enum(["configured_off", "collection_failed"]).nullable(),
}).meta(summaryEvalMeta);
export type Hardware = z.infer<typeof HardwareSchema>;

const MachineSampleProjectionSchema = z.strictObject({
  phase: TaskSamplePhaseSchema,
  memory_kb: z.strictObject({
    total: z.int().nonnegative().nullable(),
    available: z.int().nonnegative().nullable(),
  }),
  unavailable: z.record(z.string(), z.string()),
});

const MachineCpuProjectionSchema = z.union([
  z.strictObject({
    reason: z.null(),
    value: z.strictObject({
      user: z.number().finite().min(0).max(100),
      system: z.number().finite().min(0).max(100),
    }),
  }),
  z.strictObject({
    reason: z.string().min(1),
  }),
]);

export const MachineUsageSchema = z.strictObject({
  outcome: z.enum(["success", "error"]),
  end_reason: z.string().min(1),
  started_at: UtcIsoInstantSchema,
  finished_at: UtcIsoInstantSchema,
  elapsed_ms: MillisecondsSchema,
  cpu: MachineCpuProjectionSchema,
  machine_available_min_kb: z.int().nonnegative().nullable(),
  unavailable: z.record(z.string(), z.string()),
  samples: z.tuple([MachineSampleProjectionSchema, MachineSampleProjectionSchema]),
}).meta(summaryEvalMeta);
export type MachineUsage = z.infer<typeof MachineUsageSchema>;

export function isMeasurementComplete(machine: MachineUsage | null): boolean {
  if (machine === null) return false;
  const closingMemory = machine.samples[1].memory_kb;
  return (
    machine.end_reason === "explicit_stop"
    && machine.samples[1].phase === "closing"
    && machine.cpu.reason === null
    && closingMemory.total !== null
    && closingMemory.available !== null
  );
}

export const HonoServerOutcomeSchema = z.strictObject({
  version: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  server_name: z.literal("hono-server"),
  group: z.string().min(1),
  pid: PositiveInt.nullable(),
  listener: z.strictObject({
    hostname: z.enum(["127.0.0.1", "::1"]),
    port: z.int().min(0).max(65535),
  }),
  identity: z.strictObject({
    event: z.literal("typescript_api_ready"),
    nonce: Uuid4Schema,
    pid: PositiveInt,
    port: z.int().min(1).max(65535),
    group: z.string().min(1),
    modules: z.array(z.string()),
    enabled: z.boolean(),
  }).nullable(),
  startup: z.enum(["not_started", "ready", "failed"]),
  startup_ms: MillisecondsSchema.nullable(),
  shutdown: z.enum(["not_started", "stopped", "forced", "failed"]),
  exit_code: z.int().nullable(),
  log_filename: RelativePosixPathSchema.nullable(),
  log_available: z.boolean(),
  error_code: z.string().nullable(),
  cleanup_error_code: z.string().nullable(),
}).meta(summaryEvalMeta);
export type HonoServerOutcome = z.infer<typeof HonoServerOutcomeSchema>;

export const ServerOutcomeSchema = z.strictObject({
  server_name: z.enum(["hono-server", "fastapi-server", "llama-server"]),
  startup: z.enum(["not_started", "ready", "failed"]),
  startup_ms: MillisecondsSchema.nullable(),
  shutdown: z.enum(["not_started", "stopped", "forced", "failed"]),
  exit_code: z.int().nullable(),
  log_filename: RelativePosixPathSchema.nullable(),
  log_available: z.boolean(),
  error_code: z.string().nullable().default(null),
  cleanup_error_code: z.string().nullable().default(null),
}).meta(summaryEvalMeta);
export type ServerOutcome = z.infer<typeof ServerOutcomeSchema>;

export const FaithfulnessScorerEvidenceSchema = z.strictObject({
  scorer: z.literal("faithfulness-scorer"),
  origin: z.string().regex(/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[1-9]\d{0,4}$/).nullable(),
  pid: PositiveInt.nullable(),
  service_instance_id: Uuid4Schema.nullable(),
  health: FaithfulnessHealthSchema.nullable(),
  outcome: ServerOutcomeSchema,
  errors: z.array(PipelineErrorSchema),
}).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (value.outcome.server_name !== "hono-server") {
    fail("Faithfulness scorer evidence requires a hono-server outcome");
  }
  if (value.service_instance_id !== null && value.pid === null) {
    fail("Faithfulness application identity requires its PID");
  }
  if (value.errors.some(err => err.service !== "api" && err.service !== "faithfulness-scorer")) {
    fail("Faithfulness API errors must belong to faithfulness-scorer");
  }
  if (value.health !== null) {
    if (
      value.pid !== value.health.pid
      || value.service_instance_id !== value.health.service_instance_id
    ) {
      fail("Faithfulness health must match the observed process and instance identity");
    }
  }
  if (value.outcome.startup === "ready" && (value.health === null || value.health.status !== "ready")) {
    fail("Ready faithfulness API evidence requires observed model readiness");
  }
  if (value.outcome.startup === "not_started" && (value.pid !== null || value.health !== null)) {
    fail("Unstarted faithfulness API cannot claim process or health observations");
  }
}).meta(summaryEvalMeta);
export type FaithfulnessScorerEvidence = z.infer<typeof FaithfulnessScorerEvidenceSchema>;

export const UnievalScorerEvidenceSchema = z.strictObject({
  scorer: z.literal("unieval"),
  listener: ListenerSettingsSchema,
  pid: PositiveInt.nullable(),
  service_instance_id: Uuid4Schema.nullable(),
  health: SummaryEvaluatorApiHealthSchema.nullable(),
  outcome: ServerOutcomeSchema,
  errors: z.array(PipelineErrorSchema),
}).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  if (value.outcome.server_name !== "fastapi-server") {
    fail("UniEval scorer evidence requires a fastapi-server outcome");
  }
  if (value.service_instance_id !== null && value.pid === null) {
    fail("UniEval application identity requires its PID");
  }
  if (value.errors.some(err => err.service !== "api" && err.service !== "unieval")) {
    fail("UniEval API errors must belong to unieval");
  }
  if (value.outcome.log_available && value.outcome.log_filename === null) {
    fail("An available UniEval log requires its observed filename");
  }
  if (value.health !== null) {
    if (
      value.pid === null
      || value.service_instance_id !== value.health.service_instance_id
      || value.health.enabled_routes.length !== 1
      || value.health.enabled_routes[0] !== "unieval"
    ) {
      fail("UniEval health must identify the selected API process");
    }
    if (value.health.unieval.status === "ready") {
      if (value.health.unieval.service_instance_id !== value.service_instance_id) {
        fail("Ready UniEval health must identify its owned API");
      }
      if (value.health.unieval.worker === null || value.health.unieval.worker.pid === value.pid) {
        fail("Ready UniEval requires an independently owned model worker");
      }
    }
  }
  if (value.outcome.startup === "ready" && (value.health === null || value.health.status !== "ready")) {
    fail("Ready UniEval API evidence requires observed model readiness");
  }
  if (value.outcome.startup === "not_started" && (value.pid !== null || value.health !== null)) {
    fail("Unstarted UniEval API cannot claim process or health observations");
  }
}).meta(summaryEvalMeta);
export type UnievalScorerEvidence = z.infer<typeof UnievalScorerEvidenceSchema>;

export const ScorerApiEvidenceSchema = z.discriminatedUnion("scorer", [
  FaithfulnessScorerEvidenceSchema,
  UnievalScorerEvidenceSchema,
]);
export type ScorerApiEvidence = z.infer<typeof ScorerApiEvidenceSchema>;

export const PhaseShutdownSchema = z.strictObject({
  host_stopped: z.boolean().nullable(),
  llama_stopped: z.boolean().nullable().default(null),
}).meta(summaryEvalMeta);
export type PhaseShutdown = z.infer<typeof PhaseShutdownSchema>;

export const OutcomeStatusSchema = z.enum(["complete", "partial", "failed"]);
export type OutcomeStatus = z.infer<typeof OutcomeStatusSchema>;

export function hasCompletedScore(
  faithfulness: EvaluateFaithfulnessResult | null,
  unieval: UnievalResult | null,
): boolean {
  return (
    (faithfulness !== null && faithfulness.hhem !== null)
    || (unieval !== null && UNIEVAL_DIMENSIONS.some(dim => unieval.scores[dim] !== null))
  );
}

export function derivePhaseStatus(input: {
  phase: PhaseName;
  evaluation: EvaluateFaithfulnessResult | null;
  unieval: UnievalResult | null;
  hardware: Hardware | null;
  machine: MachineUsage | null;
  shutdown: PhaseShutdown;
  scorerApis: readonly ScorerApiEvidence[];
  errors: readonly PipelineError[];
}): OutcomeStatus {
  const scorerNames = new Set(input.scorerApis.map(api => api.scorer));
  const workComplete = input.phase === "evaluation"
    ? (
      input.evaluation !== null
      && input.evaluation.status === "complete"
      && input.unieval !== null
      && input.unieval.status === "complete"
      && scorerNames.size === 2
      && scorerNames.has("faithfulness-scorer")
      && scorerNames.has("unieval")
      && input.scorerApis.every(
        api =>
          api.health !== null
          && api.health.status === "ready"
          && api.outcome.startup === "ready"
          && api.outcome.shutdown === "stopped"
          && api.errors.length === 0,
      )
    )
    : input.shutdown.llama_stopped === true && input.scorerApis.length === 0;

  if (
    workComplete
    && input.shutdown.host_stopped === true
    && input.hardware !== null
    && input.hardware.status === "collected"
    && isMeasurementComplete(input.machine)
    && input.errors.length === 0
  ) {
    return "complete";
  }
  return hasCompletedScore(input.evaluation, input.unieval) ? "partial" : "failed";
}

export const PhaseEvidenceSchema = z.strictObject({
  version: z.literal(SUMMARY_EVAL_VERSION),
  run: RunIdentitySchema,
  phase: PhaseNameSchema,
  status: OutcomeStatusSchema,
  evaluation: EvaluateFaithfulnessResultSchema.nullable(),
  unieval: UnievalResultSchema.nullable().default(null),
  scorer_apis: z.array(ScorerApiEvidenceSchema).default([]),
  evaluation_request_id: Uuid4Schema.nullable().default(null),
  evaluation_correlation_id: Uuid4Schema.nullable().default(null),
  reference_summary_sha256: Sha256Schema.nullable(),
  evaluate_relevance: z.boolean(),
  hardware: HardwareSchema.nullable(),
  machine: MachineUsageSchema.nullable(),
  shutdown: PhaseShutdownSchema,
  servers: z.array(z.union([HonoServerOutcomeSchema, ServerOutcomeSchema])),
  errors: z.array(PipelineErrorSchema),
  generation_sha256: Sha256Schema.nullable().default(null),
}).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  const expected = derivePhaseStatus({
    phase: value.phase,
    evaluation: value.evaluation,
    unieval: value.unieval,
    hardware: value.hardware,
    machine: value.machine,
    shutdown: value.shutdown,
    scorerApis: value.scorer_apis,
    errors: value.errors,
  });
  if (value.status !== expected) {
    fail("Status must describe actual work, measurements and cleanup");
  }
  const names = value.scorer_apis.map(api => api.scorer);
  const pids = value.scorer_apis.map(api => api.pid).filter((pid): pid is number => pid !== null);
  const instances = value.scorer_apis
    .map(api => api.service_instance_id)
    .filter((id): id is string => id !== null);
  if (
    new Set(names).size !== names.length
    || new Set(pids).size !== pids.length
    || new Set(instances).size !== instances.length
  ) {
    fail("Scorers require distinct API process and application identities");
  }
  if (value.servers.some(server => server.server_name === "fastapi-server")) {
    fail("UniEval API outcomes belong only in their scorer records");
  }
  if (value.phase === "generation") {
    if (value.evaluation !== null || value.unieval !== null || value.scorer_apis.length > 0) {
      fail("Generation starts and scores no evaluator");
    }
    if (value.status === "complete" && value.generation_sha256 === null) {
      fail("Complete generation requires the saved receipt's byte identity");
    }
  }
  if (value.evaluation !== null) {
    const owner = value.scorer_apis.find(
      (api): api is FaithfulnessScorerEvidence => api.scorer === "faithfulness-scorer",
    );
    if (
      owner === undefined
      || owner.health === null
      || value.generation_sha256 === null
      || value.evaluation_request_id !== value.evaluation.request_id
      || value.evaluation_correlation_id !== value.evaluation.correlation_id
      || value.evaluation.service_instance_id !== owner.service_instance_id
      || value.evaluation.pid !== owner.pid
      || (value.evaluation.model !== null && !isDeepStrictEqual(value.evaluation.model, owner.health.model))
    ) {
      fail("Faithfulness scoring requires its owned API and bound request/receipt");
    }
  }
  if (value.unieval !== null) {
    const owner = value.scorer_apis.find(
      (api): api is UnievalScorerEvidence => api.scorer === "unieval",
    );
    if (
      owner === undefined
      || owner.health === null
      || value.generation_sha256 === null
      || value.evaluation_request_id !== value.unieval.request_id
      || value.evaluation_correlation_id !== value.unieval.correlation_id
      || (value.unieval.model !== null && !isDeepStrictEqual(value.unieval.model, owner.health.unieval.model))
      || (value.unieval.worker !== null && !isDeepStrictEqual(value.unieval.worker, owner.health.unieval.worker))
    ) {
      fail("UniEval scoring requires its owned API and bound request/receipt");
    }
    if (
      value.unieval.reference_summary_sha256 !== value.reference_summary_sha256
      || (
        value.unieval.effective_settings !== null
        && value.unieval.effective_settings.evaluate_relevance !== value.evaluate_relevance
      )
    ) {
      fail("UniEval must retain the exact reference and relevance selection");
    }
  }
}).meta(summaryEvalMeta);
export type PhaseEvidence = z.infer<typeof PhaseEvidenceSchema>;

export const PipelineEvidenceSchema = z.strictObject({
  version: z.literal(SUMMARY_EVAL_VERSION),
  status: OutcomeStatusSchema,
  prepared: PreparedRunSchema.nullable(),
  generation: GenerationReceiptSchema.nullable(),
  generation_phase: PhaseEvidenceSchema.nullable(),
  evaluation_phase: PhaseEvidenceSchema.nullable(),
  errors: z.array(PipelineErrorSchema),
}).superRefine((value, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: "custom", message });
  const { prepared, generation, generation_phase: genPhase, evaluation_phase: evalPhase } = value;
  if (
    generation !== null
    && (
      prepared === null
      || prepared.status !== "complete"
      || !isDeepStrictEqual(generation.run, prepared.run)
      || !isDeepStrictEqual(generation.selected, prepared.selected)
      || generation.source_sha256 !== prepared.source_sha256
      || generation.reference_summary_sha256 !== prepared.reference_summary_sha256
      || generation.evaluate_relevance !== prepared.evaluate_relevance
    )
  ) {
    fail("Generation requires this run's completed preparation");
  }
  if (
    prepared !== null
    && prepared.status !== "complete"
    && (generation !== null || genPhase !== null || evalPhase !== null)
  ) {
    fail("Incomplete preparation cannot claim model phases");
  }
  for (const [observed, expectedPhase] of [[genPhase, "generation"], [evalPhase, "evaluation"]] as const) {
    if (
      observed !== null
      && (
        observed.phase !== expectedPhase
        || prepared === null
        || !isDeepStrictEqual(observed.run, prepared.run)
        || observed.reference_summary_sha256 !== prepared.reference_summary_sha256
        || observed.evaluate_relevance !== prepared.evaluate_relevance
      )
    ) {
      fail("Every phase must retain this run and independent reference");
    }
  }
  const genHashes = new Set(
    [genPhase, evalPhase]
      .filter((p): p is PhaseEvidence => p !== null && p.generation_sha256 !== null)
      .map(p => p.generation_sha256),
  );
  if (genHashes.size > 1) {
    fail("Every phase must retain the exact saved generation bytes");
  }
  if (
    evalPhase !== null
    && (evalPhase.evaluation !== null || evalPhase.unieval !== null)
    && (
      generation === null
      || generation.status !== "complete"
      || genPhase === null
      || genPhase.shutdown.llama_stopped !== true
      || genPhase.scorer_apis.length > 0
    )
  ) {
    fail("Scoring requires the saved answer and confirmed native shutdown");
  }
  const score = evalPhase !== null && hasCompletedScore(evalPhase.evaluation, evalPhase.unieval);
  const complete = generation !== null
    && generation.status === "complete"
    && genPhase !== null
    && genPhase.status === "complete"
    && evalPhase !== null
    && evalPhase.status === "complete"
    && value.errors.length === 0;
  const expectedStatus: OutcomeStatus = complete ? "complete" : score ? "partial" : "failed";
  if (value.status !== expectedStatus) {
    fail("Combined status must retain every phase failure");
  }
}).meta(summaryEvalMeta);
export type PipelineEvidence = z.infer<typeof PipelineEvidenceSchema>;

export function describeSummaryEvalArtifactSchemas() {
  return {
    PreparedRun: z.toJSONSchema(PreparedRunSchema),
    GenerationReceipt: z.toJSONSchema(GenerationReceiptSchema),
    PhaseEvidence: z.toJSONSchema(PhaseEvidenceSchema),
    PipelineEvidence: z.toJSONSchema(PipelineEvidenceSchema),
  };
}
