/** Capture one ONNX build's slice of the judge comparison on hosted CI, inside serve-onnx's wrapped command. */
// Relative, so the llama jobs need not install serve-onnx.
import { loadServerModel, loadServingSettings } from "../../serve-onnx/src/load-serving-settings";
import { createOnnxServingClient } from "../../serve-onnx/src/request-serving";
import { captureMatrixSlice, saveMatrixResult, startMatrixResult } from "./capture-matrix-slice";
import type { MatrixCase, MatrixResult } from "./declare-canary-matrix";
import { REPO_ROOT } from "./freeze-similarity-evaluation";
import { streamedReplyLog } from "./log-streamed-reply";
import { proveOnnxThinking } from "./prove-onnx-thinking";
import { MatrixProofFailure, matrixProofPair } from "./prove-matrix-thinking";
import { selectMatrixModel } from "./read-canary-matrix";
import { buildOnnxMatrixRequest, onnxMatrixClient } from "./request-onnx-matrix-pair";
import { runMatrixCapture, type MatrixCapture } from "./run-matrix-capture";
import { requireFrozenCheckout } from "./stage-canary-matrix-cli";

export async function measureOnnxMatrix(options: MatrixCapture): Promise<MatrixResult> {
  const { input, model, output } = options;
  requireFrozenCheckout(input);
  const selected = selectMatrixModel(input, model);
  if (!("onnx_build" in selected)) throw new Error("This capture serves ONNX builds; a llama preset has its own");
  const id = selected.onnx_build;
  const settings = await loadServingSettings(REPO_ROOT);
  const build = await loadServerModel(REPO_ROOT, settings, id);
  const { IDHAZH_ONNX_SERVING_ORIGIN: origin, IDHAZH_ONNX_SERVING_LEASE: lease } = process.env;
  if (!origin || !lease) throw new Error("Run this capture as serve-onnx's command");
  const deadline = AbortSignal.any([options.signal, AbortSignal.timeout(input.settings.capture_minutes * 60_000)]);
  const client = createOnnxServingClient({ origin, lease });
  const ready = await client.readiness(deadline);
  if (ready.model_id !== id || ready.repo !== build.repo || ready.context_tokens !== build.context_tokens) {
    throw new Error("The served ONNX build differs from the committed one");
  }

  const side = (summary: string) => ({ summary, title: null, published_at: null });
  const probe = buildOnnxMatrixRequest(input, { id, model: build }, {
    left: side(matrixProofPair.left), right: side(matrixProofPair.right), reading_order: "as_filed",
  });
  const { repo, revision, files, runtime_versions, cpu_threads } = ready;
  const result: MatrixResult = {
    ...startMatrixResult(options), context_tokens: ready.context_tokens, max_tokens: probe.max_tokens,
    onnx: { build: id, repo, revision, files, runtime_versions, cpu_threads },
  };
  const save = saveMatrixResult(input, output, result);
  await save();

  try {
    await proveOnnxThinking({
      client, actual: probe, close: build.reasoning!.close, probeBudget: input.settings.probe_budget_tokens,
      signal: deadline, log: streamedReplyLog(`${model} proof`),
    });
  } catch (error) {
    if (error instanceof MatrixProofFailure) result.proof = error.proof;
    await save();
    throw error;
  }
  result.proof = "proved";
  await save();

  return captureMatrixSlice({
    client: onnxMatrixClient(client),
    buildRequest: (one: MatrixCase) => buildOnnxMatrixRequest(input, { id, model: build }, one), input, result,
    timeoutMs: (input.judge.request_timeout_minutes ?? settings.request_timeout_seconds / 60) * 60_000, deadline, save,
  });
}

if (import.meta.main) await runMatrixCapture(measureOnnxMatrix);
