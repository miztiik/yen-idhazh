/** How are same-run receipts validated into combined pipeline results and published to GITHUB_STEP_SUMMARY? */
import { appendFileSync, existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  DEFAULT_FAITHFULNESS_SETTINGS_PATH,
  loadFaithfulnessCallerSettings,
} from "./contracts/faithfulness-wire.schema";
import {
  GenerationReceiptSchema,
  hasCompletedScore,
  PhaseEvidenceSchema,
  PipelineEvidenceSchema,
  SUMMARY_EVAL_VERSION,
  textSha256,
  WorkflowError,
} from "./contracts/summary-eval-artifacts.schema";
import type {
  GenerationReceipt,
  OutcomeStatus,
  PhaseEvidence,
  PipelineError,
  PipelineEvidence,
} from "./contracts/summary-eval-artifacts.schema";
import { loadWorkflowSettings } from "./contracts/workflow-settings.schema";
import { readPreparedRun } from "./prepare-evaluation-run";
import { readManualInputs } from "./read-dispatch-inputs";
import { renderEvaluationReport } from "./render-evaluation-report";
import { readJsonArtifact, writeJsonResult, writeTextAtomic } from "./write-atomic-result";

export const MAX_STEP_SUMMARY_BYTES = 1 << 20;

export function collectEvaluationResults(
  root: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): PipelineEvidence {
  const resolvedRoot = resolve(root);
  const { prepared, settings } = readPreparedRun(resolvedRoot, env);
  const outputDir = join(resolvedRoot, settings.output_directory);

  if (prepared.status !== "complete") {
    return PipelineEvidenceSchema.parse({
      version: SUMMARY_EVAL_VERSION,
      status: "failed",
      prepared,
      generation: null,
      generation_phase: null,
      evaluation_phase: null,
      errors: [],
    });
  }

  const errors: PipelineError[] = [];
  let generation: GenerationReceipt | null = null;
  let generationSha256: string | null = null;
  let generationPhase: PhaseEvidence | null = null;
  let evaluationPhase: PhaseEvidence | null = null;

  try {
    const readGen = readJsonArtifact(
      join(outputDir, "generation.json"),
      settings.max_response_bytes,
      GenerationReceiptSchema,
      "report",
    );
    if (
      !isDeepStrictEqual(readGen.value.run, prepared.run)
      || !isDeepStrictEqual(readGen.value.selected, prepared.selected)
      || readGen.value.source_sha256 !== prepared.source_sha256
      || readGen.value.reference_summary_sha256 !== prepared.reference_summary_sha256
      || readGen.value.evaluate_relevance !== prepared.evaluate_relevance
    ) {
      throw new WorkflowError("RECEIPT_INVALID", "report");
    }
    generation = readGen.value;
    generationSha256 = readGen.sha256;
  } catch (error) {
    errors.push(
      error instanceof WorkflowError
        ? error.error
        : new WorkflowError("RECEIPT_INVALID", "report").error,
    );
  }

  for (const [filename, expectedPhase] of [
    ["generation-phase.json", "generation"],
    ["evaluation.json", "evaluation"],
  ] as const) {
    try {
      const { value: phase } = readJsonArtifact(
        join(outputDir, filename),
        settings.max_response_bytes,
        PhaseEvidenceSchema,
        "report",
      );
      if (
        !isDeepStrictEqual(phase.run, prepared.run)
        || phase.phase !== expectedPhase
        || phase.reference_summary_sha256 !== prepared.reference_summary_sha256
        || phase.evaluate_relevance !== prepared.evaluate_relevance
        || (generation !== null && phase.generation_sha256 !== generationSha256)
      ) {
        throw new WorkflowError("RECEIPT_INVALID", "report");
      }
      if (
        expectedPhase === "evaluation"
        && (phase.evaluation !== null || phase.unieval !== null)
        && (
          generation === null
          || generation.status !== "complete"
          || generationPhase === null
          || generationPhase.shutdown.llama_stopped !== true
          || generationPhase.scorer_apis.length > 0
        )
      ) {
        throw new WorkflowError("RECEIPT_INVALID", "report");
      }
      if (expectedPhase === "generation") generationPhase = phase;
      else evaluationPhase = phase;
    } catch (error) {
      errors.push(
        error instanceof WorkflowError
          ? error.error
          : new WorkflowError("RECEIPT_INVALID", "report").error,
      );
    }
  }

  const complete = generation !== null
    && generation.status === "complete"
    && generationPhase !== null
    && generationPhase.status === "complete"
    && evaluationPhase !== null
    && evaluationPhase.status === "complete"
    && errors.length === 0;
  const hasScore = evaluationPhase !== null
    && hasCompletedScore(evaluationPhase.evaluation, evaluationPhase.unieval);
  const status: OutcomeStatus = complete ? "complete" : hasScore ? "partial" : "failed";

  return PipelineEvidenceSchema.parse({
    version: SUMMARY_EVAL_VERSION,
    status,
    prepared,
    generation,
    generation_phase: generationPhase,
    evaluation_phase: evaluationPhase,
    errors,
  });
}

export function publishEvaluationReport(
  root: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { status: OutcomeStatus; reportPath: string } {
  const resolvedRoot = resolve(root);
  const workflowSettings = loadWorkflowSettings(resolvedRoot);
  const faithfulnessSettings = loadFaithfulnessCallerSettings(resolvedRoot);
  const outputDir = join(resolvedRoot, workflowSettings.output_directory);

  const evidence = collectEvaluationResults(resolvedRoot, env);
  writeJsonResult(join(outputDir, "results.json"), PipelineEvidenceSchema, evidence);

  const inputs = readManualInputs(workflowSettings, env);
  if (
    evidence.prepared !== null
    && (
      textSha256(inputs.source_text) !== evidence.prepared.source_sha256
      || inputs.reference_summary_sha256 !== evidence.prepared.reference_summary_sha256
      || inputs.evaluate_relevance !== evidence.prepared.evaluate_relevance
    )
  ) {
    throw new WorkflowError("RECEIPT_INVALID", "report");
  }

  const serverUrl = env.GITHUB_SERVER_URL;
  const repository = env.GITHUB_REPOSITORY;
  const sha = env.GITHUB_SHA;
  const summaryPath = env.GITHUB_STEP_SUMMARY;
  if (!serverUrl || !repository || !sha || !summaryPath) {
    throw new Error("Missing GitHub step summary environment variables");
  }

  const configUrl = `${serverUrl}/${repository}/blob/${sha}/${DEFAULT_FAITHFULNESS_SETTINGS_PATH}`;
  const markdown = renderEvaluationReport(evidence, inputs, faithfulnessSettings, configUrl);
  const reportPath = join(outputDir, "report.md");
  writeTextAtomic(reportPath, markdown);

  const reportBytes = Buffer.from(markdown, "utf8");
  const existingBytes = existsSync(summaryPath) ? statSync(summaryPath).size : 0;
  if (existingBytes + reportBytes.byteLength > MAX_STEP_SUMMARY_BYTES) {
    throw new Error("SUMMARY_SIZE_EXCEEDED");
  }
  appendFileSync(summaryPath, reportBytes);
  return { status: evidence.status, reportPath };
}
