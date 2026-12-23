/** How does one visible generation or evaluation phase execute work, record machine telemetry, and save phase evidence? */
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { createChildContext, createRootContext } from "@idhazh/common-contracts";
import { loadFaithfulnessCallerSettings } from "./contracts/faithfulness-wire.schema";
import {
  derivePhaseStatus,
  GenerationReceiptSchema,
  PhaseEvidenceSchema,
  SUMMARY_EVAL_VERSION,
  WorkflowError,
} from "./contracts/summary-eval-artifacts.schema";
import type {
  FaithfulnessScorerEvidence,
  GenerationReceipt,
  Hardware,
  HonoServerOutcome,
  MachineUsage,
  PhaseEvidence,
  PhaseName,
  PipelineError,
  ScorerApiEvidence,
  ServerOutcome,
  UnievalScorerEvidence,
} from "./contracts/summary-eval-artifacts.schema";
import { loadUnievalCallerSettings } from "./contracts/unieval-wire.schema";
import { generateNativeSummary, probeServerTurnMarkers } from "./derive-turn-markers";
import {
  bindEvaluationRequests,
  createEmptyPairOutcomes,
  scoreRequestsAcrossIndependentApis,
} from "./evaluate-summary-pair";
import {
  readPreparedRun, runFaithfulnessAssetPrepSubprocess, runUnievalResourcePrepSubprocess,
} from "./prepare-evaluation-run";
import { readManualInputs } from "./read-dispatch-inputs";
import { verifyStagedSelection } from "./select-evaluation-model";
import type { FaithfulnessSupervisorFn } from "./supervise-faithfulness-api";
import { SupervisedLlamaServer } from "./supervise-llama-server";
import type { LlamaCommandOverride } from "./supervise-llama-server";
import { SupervisedMachineTask } from "./supervise-machine-task";
import type { MachineTaskCommandOverride } from "./supervise-machine-task";
import type { UnievalCommandSpec } from "./supervise-unieval-api";
import { readJsonArtifact, writeJsonResult } from "./write-atomic-result";

export interface PhaseRuntimeOverrides {
  readonly llamaCommand?: LlamaCommandOverride;
  readonly machineCommand?: MachineTaskCommandOverride;
  readonly prepareFaithfulness?: () => Promise<void>;
  readonly prepareUnieval?: () => Promise<void>;
  readonly faithfulnessSupervisor?: FaithfulnessSupervisorFn;
  readonly unievalCommand?: UnievalCommandSpec;
}

export async function collectWorkflowPhase(options: {
  root: string;
  phase: PhaseName;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  signal?: AbortSignal | undefined;
  overrides?: PhaseRuntimeOverrides | undefined;
}): Promise<PhaseEvidence> {
  const root = resolve(options.root);
  const env = options.env ?? process.env;
  const { prepared, selected, settings } = readPreparedRun(root, env);
  if (prepared.status !== "complete" || prepared.selected === null) {
    const first = prepared.errors[0];
    if (first !== undefined) {
      throw new WorkflowError(first.code, first.phase, first.service, first.http_status, first.source_code);
    }
    throw new WorkflowError("ASSET_FAILED", "preparation");
  }

  const inputs = readManualInputs(settings, env);
  const outputDir = join(root, settings.output_directory);
  const logDirRel = `${settings.output_directory}/logs`;
  const destination = join(outputDir, options.phase === "generation" ? "generation-phase.json" : "evaluation.json");
  const phaseOperation = createRootContext();

  const pairOutcomes = createEmptyPairOutcomes();
  const phaseErrors: PipelineError[] = [];
  let receipt: GenerationReceipt | null = null;
  let receiptSha256: string | null = null;
  let evaluationRequestId: string | null = null;
  let evaluationCorrelationId: string | null = null;
  let hardware: Hardware | null = null;
  let machineUsage: MachineUsage | null = null;
  let hostStopped: boolean | null = null;
  let llamaStopped: boolean | null = null;
  const servers: (HonoServerOutcome | ServerOutcome)[] = [];
  let faithfulnessSnapshot: FaithfulnessScorerEvidence | null = null;
  let unievalSnapshot: UnievalScorerEvidence | null = null;

  let llamaSupervisor: SupervisedLlamaServer | null = null;
  let machineTask: SupervisedMachineTask | null = null;

  const buildPhaseSnapshot = (): PhaseEvidence => {
    const scorerApis: ScorerApiEvidence[] = [
      ...(faithfulnessSnapshot === null ? [] : [faithfulnessSnapshot]),
      ...(unievalSnapshot === null ? [] : [unievalSnapshot]),
    ];
    const shutdown = {
      host_stopped: hostStopped,
      ...(options.phase === "generation" ? { llama_stopped: llamaStopped } : { llama_stopped: null }),
    };
    const status = derivePhaseStatus({
      phase: options.phase,
      evaluation: pairOutcomes.faithfulness,
      unieval: pairOutcomes.unieval,
      hardware,
      machine: machineUsage,
      shutdown,
      scorerApis,
      errors: phaseErrors,
    });
    return PhaseEvidenceSchema.parse({
      version: SUMMARY_EVAL_VERSION,
      run: prepared.run,
      phase: options.phase,
      status,
      evaluation: pairOutcomes.faithfulness,
      unieval: pairOutcomes.unieval,
      scorer_apis: scorerApis,
      evaluation_request_id: evaluationRequestId,
      evaluation_correlation_id: evaluationCorrelationId,
      reference_summary_sha256: prepared.reference_summary_sha256,
      evaluate_relevance: prepared.evaluate_relevance,
      hardware,
      machine: machineUsage,
      shutdown,
      servers,
      errors: phaseErrors,
      generation_sha256: receiptSha256,
    });
  };

  try {
    let boundRequests: ReturnType<typeof bindEvaluationRequests> | null = null;
    const faithfulnessSettings = options.phase === "evaluation"
      ? (() => {
        try { return loadFaithfulnessCallerSettings(root); }
        catch { throw new WorkflowError("INPUT_INVALID", "input"); }
      })()
      : null;
    const unievalSettings = options.phase === "evaluation"
      ? (() => {
        try { return loadUnievalCallerSettings(root); }
        catch { throw new WorkflowError("INPUT_INVALID", "input"); }
      })()
      : null;

    if (options.phase === "evaluation") {
      const savedGen = readJsonArtifact(
        join(outputDir, "generation.json"),
        settings.max_response_bytes,
        GenerationReceiptSchema,
        "input",
      );
      receipt = savedGen.value;
      receiptSha256 = savedGen.sha256;
      const savedGenPhase = readJsonArtifact(
        join(outputDir, "generation-phase.json"),
        settings.max_response_bytes,
        PhaseEvidenceSchema,
        "input",
      );
      boundRequests = bindEvaluationRequests({
        prepared,
        inputs,
        receipt,
        generationPhase: savedGenPhase.value,
        generationSha256: receiptSha256,
      });
      evaluationRequestId = boundRequests.faithfulnessRequest.request_id ?? null;
      evaluationCorrelationId = boundRequests.faithfulnessRequest.correlation_id ?? null;
    }

    if (options.phase === "generation") {
      if (selected === null) throw new WorkflowError("RECEIPT_INVALID", "input");
      verifyStagedSelection(outputDir, selected);
      llamaSupervisor = new SupervisedLlamaServer(
        root,
        prepared,
        selected,
        settings,
        options.overrides?.llamaCommand,
      );
      await llamaSupervisor.start(options.signal);
      await llamaSupervisor.waitReady(options.signal);
    }

    try {
      machineTask = new SupervisedMachineTask(
        root,
        prepared.run,
        options.phase,
        settings,
        createChildContext(phaseOperation),
        evaluationRequestId ?? randomUUID(),
        evaluationCorrelationId ?? randomUUID(),
        options.overrides?.machineCommand,
      );
      machineTask.start();
      const readyHost = await machineTask.waitReady();
      hardware = readyHost.hardware;
      if (hardware.status !== "collected" || !readyHost.profileStarted) {
        phaseErrors.push(new WorkflowError("HOST_FAILED", "host", "host").error);
      }
    } catch (error) {
      phaseErrors.push(
        error instanceof WorkflowError
          ? error.error
          : new WorkflowError("HOST_FAILED", "host", "host").error,
      );
    }

    if (options.phase === "generation") {
      if (selected === null || llamaSupervisor === null || llamaSupervisor.loaded === null) {
        throw new WorkflowError("STARTUP_IDENTITY_MISMATCH", "generation", "llama");
      }
      llamaSupervisor.assertAlive("health");
      const markers = await probeServerTurnMarkers(selected, settings, options.signal);
      llamaSupervisor.assertAlive("generation");
      receipt = await generateNativeSummary({
        inputs,
        prepared,
        selected,
        loaded: llamaSupervisor.loaded,
        markers,
        settings,
        signal: options.signal,
      });
      receiptSha256 = writeJsonResult(join(outputDir, "generation.json"), GenerationReceiptSchema, receipt);
    } else {
      if (boundRequests === null || faithfulnessSettings === null || unievalSettings === null) {
        throw new WorkflowError("RECEIPT_INVALID", "input");
      }
      const scored = await scoreRequestsAcrossIndependentApis({
        root,
        logDirectoryRelative: logDirRel,
        run: prepared.run,
        phaseOperation,
        faithfulnessSettings,
        unievalSettings,
        workflowSettings: settings,
        signal: options.signal,
        prepareFaithfulness: options.overrides?.prepareFaithfulness
          ?? (() => runFaithfulnessAssetPrepSubprocess(root, options.signal ?? new AbortController().signal)),
        prepareUnieval: options.overrides?.prepareUnieval
          ?? (() => runUnievalResourcePrepSubprocess(root, options.signal ?? new AbortController().signal)),
        faithfulnessSupervisorOverride: options.overrides?.faithfulnessSupervisor,
        unievalCommandOverride: options.overrides?.unievalCommand,
        onFaithfulnessReady: snapshot => { faithfulnessSnapshot = snapshot; },
        onUnievalReady: snapshot => { unievalSnapshot = snapshot; },
        pairs: [
          {
            faithfulnessRequest: boundRequests.faithfulnessRequest,
            unievalRequest: boundRequests.unievalRequest,
            outcomes: pairOutcomes,
            errors: phaseErrors,
            retain: () => {
              writeJsonResult(destination, PhaseEvidenceSchema, buildPhaseSnapshot());
            },
          },
        ],
      });
      faithfulnessSnapshot = scored.faithfulnessEvidence;
      unievalSnapshot = scored.unievalEvidence;
      if (scored.faithfulnessHonoServer !== null) {
        servers.push(scored.faithfulnessHonoServer);
      }
    }
  } catch (error) {
    if (error instanceof WorkflowError) {
      phaseErrors.push(error.error);
    } else if (options.signal?.aborted) {
      phaseErrors.push(new WorkflowError("TASK_CANCELLED", options.phase).error);
    } else {
      phaseErrors.push(
        new WorkflowError(
          options.phase === "generation" ? "GENERATION_FAILED" : "EVALUATION_FAILED",
          options.phase,
        ).error,
      );
    }
  } finally {
    if (options.phase === "generation" && (receipt === null || receipt.status !== "complete")) {
      const fallbackErrors = phaseErrors.length > 0
        ? phaseErrors
        : [new WorkflowError("GENERATION_FAILED", "generation").error];
      receipt = GenerationReceiptSchema.parse({
        version: SUMMARY_EVAL_VERSION,
        run: prepared.run,
        selected: prepared.selected,
        loaded: llamaSupervisor?.loaded ?? null,
        source_sha256: prepared.source_sha256,
        reference_summary_sha256: prepared.reference_summary_sha256,
        evaluate_relevance: prepared.evaluate_relevance,
        summary_sha256: null,
        summary_text: null,
        status: "failed",
        errors: fallbackErrors,
      });
      try {
        receiptSha256 = writeJsonResult(join(outputDir, "generation.json"), GenerationReceiptSchema, receipt);
      } catch {
        phaseErrors.push(new WorkflowError("RESULT_WRITE_FAILED", "generation").error);
      }
    }

    const workComplete = options.phase === "generation"
      ? receipt !== null && receipt.status === "complete"
      : pairOutcomes.faithfulness !== null
        && pairOutcomes.faithfulness.status === "complete"
        && pairOutcomes.unieval !== null
        && pairOutcomes.unieval.status === "complete";

    if (machineTask !== null) {
      const closedMachine = await machineTask.close(workComplete);
      hostStopped = closedMachine.hostStopped;
      machineUsage = closedMachine.machine;
      if (closedMachine.server !== null) {
        servers.push(closedMachine.server);
      }
      phaseErrors.push(...closedMachine.errors);
    } else {
      hostStopped = false;
    }

    if (options.phase === "generation") {
      if (llamaSupervisor !== null) {
        try {
          await llamaSupervisor.close();
          llamaStopped = true;
        } catch (error) {
          llamaStopped = false;
          phaseErrors.push(
            error instanceof WorkflowError
              ? error.error
              : new WorkflowError("SERVICE_STOP_FAILED", "cleanup", "llama").error,
          );
        }
        servers.push(llamaSupervisor.outcome());
      } else {
        llamaStopped = false;
      }
    }
  }

  const finalEvidence = buildPhaseSnapshot();
  writeJsonResult(destination, PhaseEvidenceSchema, finalEvidence);
  return finalEvidence;
}
