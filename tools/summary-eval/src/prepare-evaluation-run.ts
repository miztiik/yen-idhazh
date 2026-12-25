/** How are the selected generation assets prepared and each scorer's assets checked? */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { LlamaRuntimeRelease, ModelObservation } from "@idhazh/common-contracts/schemas/llama-serving";
import { resolveModelObservation } from "@idhazh/llama-serving/model-observation";
import { prepareObservedModelAssets } from "@idhazh/llama-serving/prepare-native-assets";
import { readServingPreset, type ServingPreset } from "@idhazh/llama-serving/settings";
import {
  CompleteObservedPreparationSchema,
  ModelSelectionSchema,
  OBSERVED_PREPARATION_VERSION,
  ObservedPreparedRunSchema,
  PreparedRunSchema,
  textSha256,
  WorkflowError,
} from "./contracts/summary-eval-artifacts.schema";
import type { CompleteObservedPreparation, PreparedRun } from "./contracts/summary-eval-artifacts.schema";
import { loadWorkflowSettings } from "./contracts/workflow-settings.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";
import { readManualInputs } from "./read-dispatch-inputs";
import { readSelectedRuntimeRelease } from "./read-evaluation-release";
import { stageRunConfiguration, verifyEvaluationPresetSource } from "./stage-evaluation-config";
import { readJsonArtifact, writeJsonResult } from "./write-atomic-result";

export interface PrepareAssetHooks {
  readonly observeLlama?: (preset: ServingPreset, signal: AbortSignal) => Promise<{
    release: LlamaRuntimeRelease; observation: ModelObservation;
  }>;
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

function createInitialPreparedRun(root: string, env: Readonly<Record<string, string | undefined>>) {
  const settings = loadWorkflowSettings(root);
  const inputs = readManualInputs(settings, env);
  const attemptRaw = env.GITHUB_RUN_ATTEMPT ?? "1";
  if (!/^[1-9]\d*$/.test(attemptRaw)) {
    throw new WorkflowError("INPUT_INVALID", "input");
  }
  const prepared = ObservedPreparedRunSchema.parse({
    version: OBSERVED_PREPARATION_VERSION,
    run: {
      run_id: createNumericRunId(env),
      attempt: Number(attemptRaw),
      git_sha: resolveGitSha(root, env),
      started_at: new Date().toISOString(),
    },
    selected: null,
    model_observation: null,
    llama_cpp_release: null,
    source_sha256: textSha256(inputs.source_text),
    reference_summary_sha256: inputs.reference_summary_sha256,
    evaluate_relevance: inputs.evaluate_relevance,
    status: "pending",
    errors: [],
  });
  const outputDir = join(root, settings.output_directory);
  writeJsonResult(join(outputDir, "run.json"), ObservedPreparedRunSchema, prepared);
  return { prepared, inputs, settings };
}

export function readPreparedRun(
  root: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { prepared: PreparedRun; settings: WorkflowSettings } {
  const settings = loadWorkflowSettings(root);
  const { value: prepared } = readJsonArtifact(
    join(root, settings.output_directory, "run.json"),
    settings.max_response_bytes,
    PreparedRunSchema,
    "input",
  );
  const inputs = readManualInputs(settings, env);
  const expectedRunId = env.GITHUB_RUN_ID ?? prepared.run.run_id;
  const expectedAttemptRaw = env.GITHUB_RUN_ATTEMPT ?? String(prepared.run.attempt);
  const expectedGitSha = env.GITHUB_SHA ?? prepared.run.git_sha;
  if (
    !/^[1-9]\d*$/.test(expectedAttemptRaw)
    || expectedRunId !== prepared.run.run_id
    || Number(expectedAttemptRaw) !== prepared.run.attempt
    || expectedGitSha !== prepared.run.git_sha
    || textSha256(inputs.source_text) !== prepared.source_sha256
    || inputs.reference_summary_sha256 !== prepared.reference_summary_sha256
    || inputs.evaluate_relevance !== prepared.evaluate_relevance
  ) {
    throw new WorkflowError("RECEIPT_INVALID", "input");
  }
  if (prepared.selected !== null) verifyEvaluationPresetSource(root, inputs.models_file, prepared.selected);
  return { prepared, settings };
}

export async function prepareEvaluationAssets(options: {
  root: string;
  artifactOutputPath?: string | null;
  env?: Readonly<Record<string, string | undefined>>;
  signal?: AbortSignal;
  hooks?: PrepareAssetHooks;
}): Promise<CompleteObservedPreparation> {
  const root = resolve(options.root);
  const env = options.env ?? process.env;
  const signal = options.signal ?? new AbortController().signal;
  const initial = createInitialPreparedRun(root, env);
  const { inputs, settings } = initial;
  let prepared = initial.prepared;
  const outputDir = join(root, settings.output_directory);
  let failure: WorkflowError | null = null;

  try {
    if (options.artifactOutputPath) {
      writeArtifactPathsOutput(settings, options.artifactOutputPath);
    }
    if (!env.GITHUB_TOKEN && env.LLAMA_CPP_RELEASE === undefined && options.hooks?.observeLlama === undefined) {
      throw new WorkflowError("ASSET_AUTH_MISSING", "preparation");
    }
    const configRoot = join(root, "config");
    const named = inputs.models_file.trim();
    const preset = await readServingPreset({ configRoot, ...(named === "" ? {} : { modelsFile: named }) });
    const { release, observation } = options.hooks?.observeLlama === undefined
      ? {
          release: await readSelectedRuntimeRelease(env),
          observation: await resolveModelObservation({ preset, settings: preset.settings, signal }),
        }
      : await options.hooks.observeLlama(preset, signal);
    const [file] = observation.files;
    const selected = ModelSelectionSchema.parse({
      models_file: preset.models_file, declaration_sha256: preset.preset_sha256, model_id: preset.entry.id,
      repo: file.repo, revision: file.revision, filename: file.file, sha256: file.content_id.digest,
      quantisation: preset.entry.quantisation,
    });
    prepared = ObservedPreparedRunSchema.parse({
      ...prepared, selected, model_observation: observation, llama_cpp_release: release,
    });
    stageRunConfiguration(root, outputDir, selected.models_file);
    await prepareObservedModelAssets({
      root, scratch: join(outputDir, "scratch"), preset, observation, release, settings: preset.settings, signal,
    });
  } catch (error) {
    if (error instanceof WorkflowError) {
      failure = error;
    } else if (signal.aborted) {
      failure = new WorkflowError("TASK_CANCELLED", "preparation");
    } else {
      failure = new WorkflowError("ASSET_FAILED", "preparation");
    }
  }

  const outcome = ObservedPreparedRunSchema.parse({
    ...prepared,
    status: failure === null ? "complete" : "failed",
    errors: failure === null ? [] : [failure.error],
  });
  writeJsonResult(join(outputDir, "run.json"), ObservedPreparedRunSchema, outcome);
  if (failure !== null) {
    throw failure;
  }
  return CompleteObservedPreparationSchema.parse(outcome);
}
