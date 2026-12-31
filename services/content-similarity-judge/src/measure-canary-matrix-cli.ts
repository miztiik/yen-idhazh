/** Capture one llama preset's slice of the judge comparison on hosted CI, without changing the live judge. */
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import { requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { buildMatrixRequest } from "./ask-matrix-pair";
import { captureMatrixSlice, saveMatrixResult, startMatrixResult } from "./capture-matrix-slice";
import type { MatrixCase, MatrixResult } from "./declare-canary-matrix";
import { DEFAULT_CONFIG_DIR, REPO_ROOT } from "./freeze-similarity-evaluation";
import { streamedReplyLog } from "./log-streamed-reply";
import { MatrixProofFailure, matrixProofPair, proveMatrixThinking } from "./prove-matrix-thinking";
import { selectMatrixModel } from "./read-canary-matrix";
import { runMatrixCapture, type MatrixCapture } from "./run-matrix-capture";

export async function measureCanaryMatrix(options: MatrixCapture): Promise<MatrixResult> {
  const { input, model, config, output } = options;
  if (!config) throw new Error("A llama capture needs its staged --config");
  const selected = selectMatrixModel(input, model);
  if (!("models_file" in selected)) throw new Error("This capture serves llama presets; an ONNX build has its own");
  const deadline = AbortSignal.any([options.signal, AbortSignal.timeout(input.settings.capture_minutes * 60_000)]);
  const preset = await readServingPreset({
    configRoot: config, modelsFile: selected.models_file, authorityRoot: DEFAULT_CONFIG_DIR,
  });
  const { client, binding } = createBoundServingClient({ root: REPO_ROOT, signal: deadline });
  const observation = requireMatchingModelObservation(preset, binding.model_observation);
  const ready = await client.readiness();
  if (ready.model_id !== preset.entry.id || ready.preset_sha256 !== preset.preset_sha256
    || ready.weights_sha256 !== observation.files[0].content_id.digest
    || ready.runtime_build !== binding.llama_cpp_release.build
    || ready.context_tokens !== (preset.entry.server["--ctx-size"] ?? preset.entry.server["-c"])) {
    throw new Error("The served model differs from the staged preset");
  }

  const side = (summary: string) => ({ summary, title: null, published_at: null });
  const probe = buildMatrixRequest(input, preset.entry, {
    left: side(matrixProofPair.left), right: side(matrixProofPair.right), reading_order: "as_filed",
  });
  const result: MatrixResult = {
    ...startMatrixResult(options), model_observation: observation, runtime: binding.llama_cpp_release,
    server: preset.entry.server, context_tokens: ready.context_tokens, max_tokens: probe.max_tokens!,
  };
  const save = saveMatrixResult(input, output, result);
  await save();

  try {
    const close = preset.entry.reasoning_delimiters?.[1] ?? preset.entry.thinking_close;
    if (!close) throw new MatrixProofFailure("closing_marker");
    await proveMatrixThinking({
      client, actual: probe, close, probeBudget: input.settings.probe_budget_tokens, signal: deadline,
      log: streamedReplyLog(`${model} proof`),
    });
  } catch (error) {
    if (error instanceof MatrixProofFailure) result.proof = error.proof;
    await save();
    throw error;
  }
  result.proof = "proved";
  await save();

  return captureMatrixSlice({
    client, buildRequest: (one: MatrixCase) => buildMatrixRequest(input, preset.entry, one), input, result,
    timeoutMs: (input.judge.request_timeout_minutes ?? preset.entry.request_timeout_minutes) * 60_000,
    deadline, save,
  });
}

if (import.meta.main) await runMatrixCapture(measureCanaryMatrix);
