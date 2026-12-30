/** Capture one model's slice of the judge comparison on hosted CI, without changing the live judge. */
import { parseArgs } from "node:util";
import { HostHardwareRowSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { createBoundServingClient } from "@idhazh/llama-serving/binding";
import { requireMatchingModelObservation } from "@idhazh/llama-serving/model-observation";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { askMatrixPair, buildMatrixRequest } from "./ask-matrix-pair";
import {
  CanaryMatrixInputSchema, MATRIX_VERSION, type MatrixInput, type MatrixReading, type MatrixResult,
} from "./declare-canary-matrix";
import { DEFAULT_CONFIG_DIR, REPO_ROOT } from "./freeze-similarity-evaluation";
import { streamedReplyLog } from "./log-streamed-reply";
import { MatrixProofFailure, matrixProofPair, proveMatrixThinking } from "./prove-matrix-thinking";
import { admitMatrixResult, matrixInputDigest, matrixSchedule, selectMatrixModel } from "./read-canary-matrix";
import { matrixJson, writeMatrixFile } from "./stage-canary-matrix-cli";

const shortId = (id: string) => /^[0-9a-f]{64}$/u.test(id) ? id.slice(0, 12) : id;

function describeReading(reading: Exclude<MatrixReading, { state: "not_started" }>) {
  const outcome = reading.state === "accepted" ? `verdict=${reading.verdict} reason=${reading.reason}`
    : reading.state === "invalid" ? `refusal=${reading.refusal}`
    : reading.state === "transport_error" ? `failure=${reading.failure}` : "";
  return `state=${reading.state} wall_s=${(reading.wall_ms / 1000).toFixed(1)} finish=${reading.finish ?? "none"} `
    + `tokens=${reading.prompt_tokens ?? "?"}+${reading.completion_tokens ?? "?"} ${outcome}`;
}

export async function measureCanaryMatrix(options: {
  input: MatrixInput; model: string; slice: number; config: string; output: string;
  host: MatrixResult["host"]; runId: string; attempt: number; signal: AbortSignal;
}): Promise<MatrixResult> {
  const { input, model, slice, config, output, host } = options;
  const deadline = AbortSignal.any([options.signal, AbortSignal.timeout(input.settings.capture_minutes * 60_000)]);
  const { models_file } = selectMatrixModel(input, model);
  const preset = await readServingPreset({ configRoot: config, modelsFile: models_file, authorityRoot: DEFAULT_CONFIG_DIR });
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
  const cases = matrixSchedule(input, slice);
  const result: MatrixResult = {
    version: MATRIX_VERSION, input_sha256: matrixInputDigest(input), git_sha: input.git_sha,
    run_id: options.runId, attempt: options.attempt, model, slice, slices: input.slices,
    model_observation: observation, runtime: binding.llama_cpp_release, host,
    runner_image: process.env.ImageVersion ?? null, server: preset.entry.server, context_tokens: ready.context_tokens,
    reasoning: input.settings.reasoning, reason_max_chars: input.settings.reason_max_chars,
    max_tokens: probe.max_tokens!, proof: "not_run",
    slots: cases.map(one => ({
      model, case_id: one.id, cohort: one.cohort, reading_order: one.reading_order, host: host.cpu_model,
      reading: { state: "not_started" },
    })),
  };
  const save = () => writeMatrixFile(output, `${model}-slice-${slice}.json`, matrixJson(admitMatrixResult(input, result)));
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

  const timeoutMs = (input.judge.request_timeout_minutes ?? preset.entry.request_timeout_minutes) * 60_000;
  const started = performance.now();
  for (const [index, one] of cases.entries()) {
    if (deadline.aborted) break;
    const log = streamedReplyLog(`${model} ${shortId(one.id)}`);
    log.note("reading", `${index + 1}/${cases.length} case=${one.id} order=${one.reading_order}`);
    const reading = await askMatrixPair(client, buildMatrixRequest(input, preset.entry, one), {
      maxChars: input.settings.reason_max_chars, timeoutMs, signal: deadline, log,
    });
    result.slots[index]!.reading = reading;
    await save();
    const minutesLeft = (performance.now() - started) / (index + 1) * (cases.length - index - 1) / 60_000;
    log.note("reply", `${describeReading(reading)}; about ${minutesLeft.toFixed(0)} min left in this slice`);
    writeEventLine({ event: "canary_matrix_reading", model, slice, case_id: one.id, state: reading.state, wall_ms: reading.wall_ms });
  }
  return result;
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    input: { type: "string" }, model: { type: "string" }, slice: { type: "string" },
    config: { type: "string" }, output: { type: "string" }, host: { type: "string" },
  } });
  const { input, model, slice, config, output, host } = values;
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    if (process.env.GITHUB_ACTIONS !== "true" || !input || !model || !slice || !config || !output || !host
      || !process.env.GITHUB_RUN_ID || !process.env.GITHUB_RUN_ATTEMPT) throw new Error("Comparison inference requires hosted CI inputs");
    const result = await measureCanaryMatrix({
      input: CanaryMatrixInputSchema.parse(await Bun.file(input).json()), model, slice: Number(slice), config, output,
      host: HostHardwareRowSchema.parse(await Bun.file(host).json()),
      runId: process.env.GITHUB_RUN_ID, attempt: Number(process.env.GITHUB_RUN_ATTEMPT), signal: stop.signal,
    });
    const pending = result.slots.filter(slot => slot.reading.state === "not_started").length;
    if (pending) {
      writeLogLine(`The capture deadline left ${pending} of ${result.slots.length} cases not started; add slices.`);
      process.exitCode = 1;
    }
  } catch (error) {
    writeEventLine({ event: "canary_matrix_failed", proof: error instanceof MatrixProofFailure ? error.proof : null,
      check: error instanceof MatrixProofFailure ? error.check : null,
      error: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message.slice(0, 500) : null });
    process.exitCode = 1;
  } finally {
    process.off("SIGTERM", cancel);
    process.off("SIGINT", cancel);
  }
}
