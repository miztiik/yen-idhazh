/** How are exported saved summaries scored through supervised faithfulness-scorer and UniEval APIs? */
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import {
  DEFAULT_FAITHFULNESS_ASSETS_PATH,
  EvaluateFaithfulnessRequestSchema,
  EvaluateFaithfulnessResultSchema,
  loadFaithfulnessCallerSettings,
} from "./contracts/faithfulness-wire.schema";
import type { EvaluateFaithfulnessRequest } from "./contracts/faithfulness-wire.schema";
import {
  RunIdentitySchema,
  textSha256,
  WorkflowError,
} from "./contracts/summary-eval-artifacts.schema";
import type { PipelineError, RunIdentity } from "./contracts/summary-eval-artifacts.schema";
import {
  loadUnievalCallerSettings,
  UnievalRequestSchema,
  UnievalResultSchema,
} from "./contracts/unieval-wire.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";
import { createEmptyPairOutcomes, scoreRequestsAcrossIndependentApis } from "./evaluate-summary-pair";
import type { PairEvaluationOutcomes } from "./evaluate-summary-pair";
import {
  runFaithfulnessAssetPrepSubprocess,
  runUnievalResourcePrepSubprocess,
} from "./prepare-evaluation-run";
import { renderSavedScoresReport } from "./render-saved-scores";
import type { FaithfulnessSupervisorFn } from "./supervise-faithfulness-api";
import type { UnievalCommandSpec } from "./supervise-unieval-api";
import { readBoundedFileBytes, writeJsonResult, writeTextAtomic } from "./write-atomic-result";

export interface SavedRequestEntry {
  readonly request: EvaluateFaithfulnessRequest;
  readonly key: string;
  readonly outcomes: PairEvaluationOutcomes;
  readonly errors: PipelineError[];
}

export function readSavedEvaluationRequests(
  requestsFilePath: string,
  maxBytes: number,
): SavedRequestEntry[] {
  const bytes = readBoundedFileBytes(requestsFilePath, maxBytes, {
    phase: "input",
    tooLargeCode: "INPUT_TOO_LARGE",
  });
  let lines: string[];
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    lines = text.split(/\r?\n/).filter(line => line.length > 0);
  } catch {
    throw new WorkflowError("INPUT_INVALID", "input");
  }
  if (lines.length === 0) {
    throw new WorkflowError("INPUT_INVALID", "input");
  }
  const seenRequestIds = new Set<string>();
  return lines.map(line => {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new WorkflowError("INPUT_INVALID", "input");
    }
    const parsed = EvaluateFaithfulnessRequestSchema.safeParse(raw);
    if (
      !parsed.success
      || parsed.data.request_id === undefined
      || parsed.data.correlation_id === undefined
      || parsed.data.hhem_full !== false
      || seenRequestIds.has(parsed.data.request_id)
    ) {
      throw new WorkflowError("INPUT_INVALID", "input");
    }
    seenRequestIds.add(parsed.data.request_id);
    const canonical = JSON.stringify(parsed.data);
    return {
      request: parsed.data,
      key: textSha256(canonical),
      outcomes: createEmptyPairOutcomes(),
      errors: [],
    };
  });
}

function buildSavedRunIdentity(env: Readonly<Record<string, string | undefined>>): RunIdentity {
  const runId = env.GITHUB_RUN_ID ?? BigInt(`0x${randomUUID().replaceAll("-", "")}`).toString(10);
  const attemptRaw = env.GITHUB_RUN_ATTEMPT ?? "1";
  const gitSha = env.GITHUB_SHA && /^[0-9a-f]{40}$/.test(env.GITHUB_SHA)
    ? env.GITHUB_SHA
    : "0".repeat(40);
  return RunIdentitySchema.parse({
    run_id: runId,
    attempt: /^[1-9]\d*$/.test(attemptRaw) ? Number(attemptRaw) : 1,
    git_sha: gitSha,
    started_at: new Date().toISOString(),
  });
}

export async function runScoreSavedEvaluation(options: {
  root: string;
  requestsPath: string;
  workflowSettings: WorkflowSettings;
  env?: Readonly<Record<string, string | undefined>> | undefined;
  signal?: AbortSignal | undefined;
  prepareFaithfulness?: ((root: string, signal: AbortSignal) => Promise<void>) | undefined;
  prepareUnieval?: ((root: string, signal: AbortSignal) => Promise<void>) | undefined;
  faithfulnessSupervisorOverride?: FaithfulnessSupervisorFn | undefined;
  unievalCommandOverride?: UnievalCommandSpec | undefined;
}): Promise<{ ok: boolean; errors: PipelineError[] }> {
  const root = resolve(options.root);
  const env = options.env ?? process.env;
  const signal = options.signal ?? new AbortController().signal;
  const savedDir = join(root, options.workflowSettings.output_directory, "saved-summaries");
  const logDirRel = `${options.workflowSettings.output_directory}/logs`;
  mkdirSync(savedDir, { recursive: true });
  mkdirSync(join(root, logDirRel), { recursive: true });

  if (env.GITHUB_OUTPUT) {
    const relOutput = relative(root, savedDir).replaceAll("\\", "/");
    appendFileSync(
      env.GITHUB_OUTPUT,
      `output_directory=${relOutput}\nlog_directory=${logDirRel}\n`,
      "utf8",
    );
  }

  let summaries: SavedRequestEntry[] = [];
  const workflowErrors: PipelineError[] = [];

  try {
    summaries = readSavedEvaluationRequests(options.requestsPath, options.workflowSettings.max_input_bytes);
    const faithfulnessSettings = (() => {
      try { return loadFaithfulnessCallerSettings(root); }
      catch { throw new WorkflowError("INPUT_INVALID", "input"); }
    })();
    const unievalSettings = (() => {
      try { return loadUnievalCallerSettings(root); }
      catch { throw new WorkflowError("INPUT_INVALID", "input"); }
    })();

    let faithfulnessPrepFailed = false;
    let unievalPrepFailed = false;

    const prepFaithfulness = options.prepareFaithfulness
      ?? (async (r: string, sig: AbortSignal) => {
        if (!existsSync(join(r, DEFAULT_FAITHFULNESS_ASSETS_PATH))) {
          await runFaithfulnessAssetPrepSubprocess(r, sig);
        }
      });
    const prepUnieval = options.prepareUnieval ?? runUnievalResourcePrepSubprocess;

    await Promise.all([
      prepFaithfulness(root, signal).catch(() => {
        faithfulnessPrepFailed = true;
        workflowErrors.push(new WorkflowError("ASSET_FAILED", "preparation", "faithfulness-scorer").error);
      }),
      prepUnieval(root, signal).catch(() => {
        unievalPrepFailed = true;
        workflowErrors.push(new WorkflowError("ASSET_FAILED", "preparation", "unieval").error);
      }),
    ]);

    const run = buildSavedRunIdentity(env);
    const operation = createRootContext();

    const savePairOutputs = (entry: SavedRequestEntry) => {
      if (entry.outcomes.faithfulness !== null) {
        writeJsonResult(
          join(savedDir, `${entry.key}-hhem.json`),
          EvaluateFaithfulnessResultSchema,
          entry.outcomes.faithfulness,
        );
      }
      if (entry.outcomes.unieval !== null) {
        writeJsonResult(
          join(savedDir, `${entry.key}-unieval.json`),
          UnievalResultSchema,
          entry.outcomes.unieval,
        );
      }
    };

    const scored = await scoreRequestsAcrossIndependentApis({
      root,
      logDirectoryRelative: logDirRel,
      run,
      phaseOperation: operation,
      faithfulnessSettings,
      unievalSettings,
      workflowSettings: options.workflowSettings,
      signal,
      faithfulnessSupervisorOverride: faithfulnessPrepFailed
        ? async () => { throw new WorkflowError("ASSET_FAILED", "preparation", "faithfulness-scorer"); }
        : options.faithfulnessSupervisorOverride,
      unievalCommandOverride: unievalPrepFailed
        ? { executable: "false", args: [] }
        : options.unievalCommandOverride,
      pairs: summaries.map(entry => ({
        faithfulnessRequest: entry.request,
        unievalRequest: UnievalRequestSchema.parse({
          source_text: entry.request.source_text,
          summary_text: entry.request.summary_text,
          request_id: entry.request.request_id,
          correlation_id: entry.request.correlation_id,
        }),
        outcomes: entry.outcomes,
        errors: entry.errors,
        retain: () => savePairOutputs(entry),
      })),
    });

    if (!faithfulnessPrepFailed) workflowErrors.push(...scored.faithfulnessEvidence.errors);
    if (!unievalPrepFailed) workflowErrors.push(...scored.unievalEvidence.errors);
  } catch (error) {
    if (error instanceof WorkflowError) {
      workflowErrors.push(error.error);
    } else if (signal.aborted) {
      workflowErrors.push(new WorkflowError("TASK_CANCELLED", "evaluation").error);
    } else {
      workflowErrors.push(new WorkflowError("EVALUATION_FAILED", "evaluation").error);
    }
  }

  const reportMarkdown = renderSavedScoresReport(summaries, workflowErrors);
  writeTextAtomic(join(savedDir, "report.md"), reportMarkdown);
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, reportMarkdown, "utf8");
  }

  const allErrors = [
    ...workflowErrors,
    ...summaries.flatMap(entry => entry.errors),
  ];
  const allComplete = summaries.length > 0
    && allErrors.length === 0
    && summaries.every(
      entry =>
        entry.outcomes.faithfulness !== null
        && entry.outcomes.faithfulness.status === "complete"
        && entry.outcomes.unieval !== null
        && entry.outcomes.unieval.status === "complete",
    );
  return { ok: allComplete, errors: allErrors };
}
