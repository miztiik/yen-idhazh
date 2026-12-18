/** How do standalone faithfulness-scorer and UniEval score one source/summary pair concurrently with isolated failure handling? */
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ResponseTraceObservation } from "./call-local-http";
import { EvaluateFaithfulnessRequestSchema } from "./contracts/faithfulness-wire.schema";
import type {
  EvaluateFaithfulnessRequest,
  EvaluateFaithfulnessResult,
  FaithfulnessCallerSettings,
} from "./contracts/faithfulness-wire.schema";
import { textSha256, WorkflowError } from "./contracts/summary-eval-artifacts.schema";
import type {
  FaithfulnessScorerEvidence,
  GenerationReceipt,
  HonoServerOutcome,
  PhaseEvidence,
  PipelineError,
  PreparedRun,
  RunIdentity,
  UnievalScorerEvidence,
} from "./contracts/summary-eval-artifacts.schema";
import { UnievalRequestSchema } from "./contracts/unieval-wire.schema";
import type { LoadedUnievalCallerSettings, UnievalRequest, UnievalResult } from "./contracts/unieval-wire.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";
import type { ManualInputs } from "./read-dispatch-inputs";
import { withSupervisedFaithfulnessScorer } from "./supervise-faithfulness-api";
import type { FaithfulnessSupervisorFn } from "./supervise-faithfulness-api";
import { withSupervisedUnievalScorer } from "./supervise-unieval-api";
import type { UnievalCommandSpec } from "./supervise-unieval-api";

export interface PairEvaluationOutcomes {
  faithfulness: EvaluateFaithfulnessResult | null;
  unieval: UnievalResult | null;
  faithfulnessTrace: ResponseTraceObservation | null;
  unievalTrace: ResponseTraceObservation | null;
}

export function createEmptyPairOutcomes(): PairEvaluationOutcomes {
  return {
    faithfulness: null,
    unieval: null,
    faithfulnessTrace: null,
    unievalTrace: null,
  };
}

export function bindEvaluationRequests(input: {
  prepared: PreparedRun;
  inputs: ManualInputs;
  receipt: GenerationReceipt;
  generationPhase: PhaseEvidence;
  generationSha256: string;
}): { faithfulnessRequest: EvaluateFaithfulnessRequest; unievalRequest: UnievalRequest } {
  const { prepared, inputs, receipt, generationPhase, generationSha256 } = input;
  if (
    prepared.status !== "complete"
    || receipt.status !== "complete"
    || receipt.summary_text === null
    || receipt.loaded === null
    || !isDeepStrictEqual(receipt.run, prepared.run)
    || !isDeepStrictEqual(receipt.selected, prepared.selected)
    || receipt.source_sha256 !== textSha256(inputs.source_text)
    || receipt.source_sha256 !== prepared.source_sha256
    || receipt.reference_summary_sha256 !== prepared.reference_summary_sha256
    || receipt.reference_summary_sha256 !== inputs.reference_summary_sha256
    || receipt.evaluate_relevance !== prepared.evaluate_relevance
    || receipt.evaluate_relevance !== inputs.evaluate_relevance
    || receipt.summary_sha256 !== textSha256(receipt.summary_text)
    || receipt.loaded.model_id !== prepared.selected.model_id
    || receipt.loaded.sha256 !== prepared.selected.sha256
    || receipt.loaded.weights_path !== `backend/models/${prepared.selected.filename}`
    || !isDeepStrictEqual(generationPhase.run, prepared.run)
    || generationPhase.phase !== "generation"
    || generationPhase.shutdown.llama_stopped !== true
    || generationPhase.scorer_apis.length > 0
    || generationPhase.shutdown.host_stopped !== true
    || generationPhase.generation_sha256 !== generationSha256
    || generationPhase.reference_summary_sha256 !== prepared.reference_summary_sha256
    || generationPhase.evaluate_relevance !== prepared.evaluate_relevance
  ) {
    throw new WorkflowError("RECEIPT_INVALID", "input");
  }

  const requestId = randomUUID();
  const correlationId = randomUUID();
  const faithfulnessRequest = EvaluateFaithfulnessRequestSchema.parse({
    source_text: inputs.source_text,
    summary_text: receipt.summary_text,
    hhem_full: false,
    request_id: requestId,
    correlation_id: correlationId,
  });
  const unievalRequest = UnievalRequestSchema.parse({
    source_text: faithfulnessRequest.source_text,
    summary_text: faithfulnessRequest.summary_text,
    ...(inputs.reference_summary_text === undefined
      ? {}
      : { reference_summary_text: inputs.reference_summary_text }),
    ...(inputs.consistency_source_mode === undefined
      ? {}
      : { consistency_source_mode: inputs.consistency_source_mode }),
    evaluate_relevance: prepared.evaluate_relevance,
    request_id: requestId,
    correlation_id: correlationId,
  });
  return { faithfulnessRequest, unievalRequest };
}

export async function scoreRequestsAcrossIndependentApis(input: {
  root: string;
  logDirectoryRelative: string;
  run: RunIdentity;
  phaseOperation: OperationMetadata;
  faithfulnessSettings: FaithfulnessCallerSettings;
  unievalSettings: LoadedUnievalCallerSettings;
  workflowSettings: WorkflowSettings;
  pairs: readonly {
    readonly faithfulnessRequest: EvaluateFaithfulnessRequest;
    readonly unievalRequest: UnievalRequest;
    readonly outcomes: PairEvaluationOutcomes;
    readonly errors: PipelineError[];
    readonly retain: () => void;
  }[];
  signal?: AbortSignal | undefined;
  faithfulnessSupervisorOverride?: FaithfulnessSupervisorFn | undefined;
  unievalCommandOverride?: UnievalCommandSpec | undefined;
  onFaithfulnessReady?: ((snapshot: FaithfulnessScorerEvidence) => void) | undefined;
  onUnievalReady?: ((snapshot: UnievalScorerEvidence) => void) | undefined;
}): Promise<{
  faithfulnessEvidence: FaithfulnessScorerEvidence;
  faithfulnessHonoServer: HonoServerOutcome | null;
  unievalEvidence: UnievalScorerEvidence;
}> {
  for (const pair of input.pairs) {
    if (
      pair.faithfulnessRequest.source_text !== pair.unievalRequest.source_text
      || pair.faithfulnessRequest.summary_text !== pair.unievalRequest.summary_text
      || pair.faithfulnessRequest.request_id !== pair.unievalRequest.request_id
      || pair.faithfulnessRequest.correlation_id !== pair.unievalRequest.correlation_id
    ) {
      throw new WorkflowError("RECEIPT_INVALID", "input");
    }
  }

  const safeRetain = (pair: typeof input.pairs[number]) => {
    try {
      pair.retain();
    } catch {
      pair.errors.push(new WorkflowError("RESULT_WRITE_FAILED", "evaluation").error);
    }
  };

  const faithfulnessBranch = withSupervisedFaithfulnessScorer({
    root: input.root,
    logDirectoryRelative: input.logDirectoryRelative,
    run: input.run,
    phaseOperation: input.phaseOperation,
    callerSettings: input.faithfulnessSettings,
    workflowSettings: input.workflowSettings,
    signal: input.signal,
    superviseOverride: input.faithfulnessSupervisorOverride,
    onReady: input.onFaithfulnessReady,
    async evaluate(callFaithfulness) {
      for (const pair of input.pairs) {
        try {
          const { status, result } = await callFaithfulness(pair.faithfulnessRequest, obs => {
            pair.outcomes.faithfulnessTrace = obs;
          });
          pair.outcomes.faithfulness = result;
          if (status !== 200 || result.status !== "complete") {
            pair.errors.push(
              new WorkflowError("EVALUATION_FAILED", "evaluation", "faithfulness-scorer", status).error,
            );
          }
        } catch (error) {
          if (error instanceof WorkflowError) {
            pair.errors.push(error.error);
          } else if (input.signal?.aborted) {
            pair.errors.push(new WorkflowError("TASK_CANCELLED", "evaluation", "faithfulness-scorer").error);
            throw error;
          } else {
            pair.errors.push(new WorkflowError("EVALUATION_FAILED", "evaluation", "faithfulness-scorer").error);
          }
        } finally {
          safeRetain(pair);
        }
      }
    },
  });

  const unievalBranch = withSupervisedUnievalScorer({
    root: input.root,
    logDirectoryRelative: input.logDirectoryRelative,
    run: input.run,
    phaseOperation: input.phaseOperation,
    unievalSettings: input.unievalSettings,
    workflowSettings: input.workflowSettings,
    signal: input.signal,
    commandOverride: input.unievalCommandOverride,
    onReady: input.onUnievalReady,
    async evaluate(callUnieval) {
      for (const pair of input.pairs) {
        try {
          const expectedRefHash = pair.unievalRequest.reference_summary_text !== undefined
            ? textSha256(pair.unievalRequest.reference_summary_text)
            : null;
          const { status, result } = await callUnieval(pair.unievalRequest, obs => {
            pair.outcomes.unievalTrace = obs;
          });
          if (result.reference_summary_sha256 !== expectedRefHash) {
            throw new WorkflowError("RECEIPT_INVALID", "evaluation", "unieval", status);
          }
          pair.outcomes.unieval = result;
          if (status !== 200 || result.status !== "complete") {
            pair.errors.push(new WorkflowError("EVALUATION_FAILED", "evaluation", "unieval", status).error);
          }
        } catch (error) {
          if (error instanceof WorkflowError) {
            pair.errors.push(error.error);
          } else if (input.signal?.aborted) {
            pair.errors.push(new WorkflowError("TASK_CANCELLED", "evaluation", "unieval").error);
            throw error;
          } else {
            pair.errors.push(new WorkflowError("EVALUATION_FAILED", "evaluation", "unieval").error);
          }
        } finally {
          safeRetain(pair);
        }
      }
    },
  });

  const [faithfulnessSession, unievalEvidence] = await Promise.all([
    faithfulnessBranch,
    unievalBranch,
  ]);

  return {
    faithfulnessEvidence: faithfulnessSession.evidence,
    faithfulnessHonoServer: faithfulnessSession.honoServer,
    unievalEvidence,
  };
}
