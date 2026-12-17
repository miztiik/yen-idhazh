/** How are the selected run, model weights, faithfulness ONNX assets, and UniEval resources prepared before generation? */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  PreparedRunSchema,
  SUMMARY_EVAL_VERSION,
  textSha256,
  WorkflowError,
} from "./contracts/summary-eval-artifacts.schema";
import type { PreparedRun } from "./contracts/summary-eval-artifacts.schema";
import { loadWorkflowSettings } from "./contracts/workflow-settings.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";
import { ensureDeclaredModelAssets, installLlamaRuntimeArchive, readSelectedRuntimeRelease } from "./prepare-llama-assets";
import { readManualInputs } from "./read-dispatch-inputs";
import { selectEvaluationModel, stageRunConfiguration } from "./select-evaluation-model";
import type { SelectedEvaluationModel } from "./select-evaluation-model";
import { readJsonArtifact, writeJsonResult } from "./write-atomic-result";

export interface PrepareAssetHooks {
  readonly prepareLlama?: (root: string, outputDir: string, selected: SelectedEvaluationModel, signal: AbortSignal) => Promise<void>;
  readonly prepareFaithfulness?: (root: string, signal: AbortSignal) => Promise<void>;
  readonly prepareUnieval?: (root: string, signal: AbortSignal) => Promise<void>;
}

function resolveGitSha(root: string, env: Readonly<Record<string, string | undefined>>): string {
  if (env.GITHUB_SHA) return env.GITHUB_SHA;
  return execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function createNumericRunId(env: Readonly<Record<string, string | undefined>>): string {
  if (env.GITHUB_RUN_ID) return env.GITHUB_RUN_ID;
  const hex = randomUUID().replaceAll("-", "");
  return BigInt(`0x${hex}`).toString(10);
}

export function writeArtifactPathsOutput(
  settings: WorkflowSettings,
  githubOutputPath: string,
): void {
  appendFileSync(
    githubOutputPath,
    `output_directory=${settings.output_directory}\nnative_log_directory=${settings.native_log_directory}\n`,
    "utf8",
  );
}

export async function runFaithfulnessAssetPrepSubprocess(
  root: string,
  signal: AbortSignal,
): Promise<void> {
  const scriptPath = join(root, "services", "faithfulness-scorer", "scripts", "prepare-assets.ts");
  const child = Bun.spawn([process.execPath, "run", "--no-install", scriptPath, "--root", root], {
    cwd: root,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
    signal,
  });
  const [exitCode] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  signal.throwIfAborted();
  if (exitCode !== 0) {
    throw new Error("Faithfulness asset preparation failed");
  }
}

export async function runUnievalResourcePrepSubprocess(
  root: string,
  signal: AbortSignal,
): Promise<void> {
  const uv = Bun.which("uv");
  if (uv === null) {
    throw new Error("uv is required to prepare UniEval resources");
  }
  const projectDir = join(root, "services", "summary_evaluator");
  const scriptPath = join(projectDir, "scripts", "prepare-unieval-resources.py");
  const child = Bun.spawn(
    [uv, "run", "--project", projectDir, "--no-sync", "python", scriptPath, "--root", root, "--include-weights"],
    {
      cwd: root,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
      signal,
    },
  );
  const [exitCode] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  signal.throwIfAborted();
  if (exitCode !== 0) {
    throw new Error("UniEval resource preparation failed");
  }
}

export async function defaultPrepareLlama(
  root: string,
  outputDir: string,
  selected: SelectedEvaluationModel,
  signal: AbortSignal,
  env: Readonly<Record<string, string | undefined>>,
): Promise<void> {
  const release = await readSelectedRuntimeRelease(env);
  await installLlamaRuntimeArchive(root, join(outputDir, "scratch"), release, signal);
  await ensureDeclaredModelAssets(root, selected.files, signal, true);
}

export function createInitialPreparedRun(
  root: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { prepared: PreparedRun; selected: SelectedEvaluationModel; settings: WorkflowSettings } {
  const settings = loadWorkflowSettings(root);
  const inputs = readManualInputs(settings, env);
  const selected = selectEvaluationModel(root, inputs.models_file);
  const attemptRaw = env.GITHUB_RUN_ATTEMPT ?? "1";
  if (!/^[1-9]\d*$/.test(attemptRaw)) {
    throw new WorkflowError("INPUT_INVALID", "input");
  }
  const prepared = PreparedRunSchema.parse({
    version: SUMMARY_EVAL_VERSION,
    run: {
      run_id: createNumericRunId(env),
      attempt: Number(attemptRaw),
      git_sha: resolveGitSha(root, env),
      started_at: new Date().toISOString(),
    },
    selected: selected.identity,
    source_sha256: textSha256(inputs.source_text),
    reference_summary_sha256: inputs.reference_summary_sha256,
    evaluate_relevance: inputs.evaluate_relevance,
    status: "pending",
    errors: [],
  });
  const outputDir = join(root, settings.output_directory);
  writeJsonResult(join(outputDir, "run.json"), PreparedRunSchema, prepared);
  return { prepared, selected, settings };
}

export function readPreparedRun(
  root: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { prepared: PreparedRun; selected: SelectedEvaluationModel; settings: WorkflowSettings } {
  const settings = loadWorkflowSettings(root);
  const { value: prepared } = readJsonArtifact(
    join(root, settings.output_directory, "run.json"),
    settings.max_response_bytes,
    PreparedRunSchema,
    "input",
  );
  const inputs = readManualInputs(settings, env);
  const selected = selectEvaluationModel(root, inputs.models_file);
  const expectedRunId = env.GITHUB_RUN_ID ?? prepared.run.run_id;
  const expectedAttemptRaw = env.GITHUB_RUN_ATTEMPT ?? String(prepared.run.attempt);
  const expectedGitSha = env.GITHUB_SHA ?? prepared.run.git_sha;
  if (
    !/^[1-9]\d*$/.test(expectedAttemptRaw)
    || expectedRunId !== prepared.run.run_id
    || Number(expectedAttemptRaw) !== prepared.run.attempt
    || expectedGitSha !== prepared.run.git_sha
    || !isDeepStrictEqual(selected.identity, prepared.selected)
    || textSha256(inputs.source_text) !== prepared.source_sha256
    || inputs.reference_summary_sha256 !== prepared.reference_summary_sha256
    || inputs.evaluate_relevance !== prepared.evaluate_relevance
  ) {
    throw new WorkflowError("RECEIPT_INVALID", "input");
  }
  return { prepared, selected, settings };
}

export async function prepareEvaluationAssets(options: {
  root: string;
  artifactOutputPath?: string | null;
  env?: Readonly<Record<string, string | undefined>>;
  signal?: AbortSignal;
  hooks?: PrepareAssetHooks;
}): Promise<PreparedRun> {
  const root = resolve(options.root);
  const env = options.env ?? process.env;
  const signal = options.signal ?? new AbortController().signal;
  const { prepared, selected, settings } = createInitialPreparedRun(root, env);
  const outputDir = join(root, settings.output_directory);
  let failure: WorkflowError | null = null;

  try {
    if (options.artifactOutputPath) {
      writeArtifactPathsOutput(settings, options.artifactOutputPath);
    }
    if (!env.GITHUB_TOKEN) {
      throw new WorkflowError("ASSET_AUTH_MISSING", "preparation");
    }
    stageRunConfiguration(root, outputDir, selected);
    const prepareLlama = options.hooks?.prepareLlama
      ?? ((r, out, sel, sig) => defaultPrepareLlama(r, out, sel, sig, env));
    const prepareFaithfulness = options.hooks?.prepareFaithfulness ?? runFaithfulnessAssetPrepSubprocess;
    const prepareUnieval = options.hooks?.prepareUnieval ?? runUnievalResourcePrepSubprocess;

    await prepareLlama(root, outputDir, selected, signal);
    await prepareFaithfulness(root, signal);
    await prepareUnieval(root, signal);
  } catch (error) {
    if (error instanceof WorkflowError) {
      failure = error;
    } else if (signal.aborted) {
      failure = new WorkflowError("TASK_CANCELLED", "preparation");
    } else {
      failure = new WorkflowError("ASSET_FAILED", "preparation");
    }
  }

  const outcome = PreparedRunSchema.parse({
    ...prepared,
    status: failure === null ? "complete" : "failed",
    errors: failure === null ? [] : [failure.error],
  });
  writeJsonResult(join(outputDir, "run.json"), PreparedRunSchema, outcome);
  if (failure !== null) {
    throw failure;
  }
  return outcome;
}
