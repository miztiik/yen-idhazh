/** Capture one hosted comparison shard without changing the live judge. */
import { parseArgs } from "node:util";
import { HostHardwareRowSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { GenerateModelCompletionRequestSchema, ServingApiError,
  type GenerateModelCompletionRequest, type GenerateModelCompletionResponse,
} from "@idhazh/llama-serving/contracts";
import { openSimilarityEvaluationServing } from "./capture-similarity-evaluation";
import {
  CanaryMatrixInputSchema, MatrixPhaseSchema, type MatrixArm, type MatrixInput, type MatrixPhase,
  type MatrixResult, type MatrixSlot,
} from "./declare-canary-matrix";
import { REPO_ROOT } from "./freeze-similarity-evaluation";
import { MatrixProofFailure, matrixProofPair, proveMatrixThinking } from "./prove-matrix-thinking";
import { admitMatrixResult, armsForPhase, matrixInputDigest, matrixSchedule, selectMatrixModel } from "./read-canary-matrix";
import { readChatContent, readChatVerdict } from "./read-chat-verdict";
import { readSimilaritySystemPrompt } from "./read-similarity-config";
import { shaText } from "./similarity-digests";
import { matrixJson, matrixPromptFile, writeMatrixFile } from "./stage-canary-matrix-cli";

type Serving = Awaited<ReturnType<typeof openSimilarityEvaluationServing>>;
type Reading = MatrixSlot["reading"];

function requestFor(runtime: Serving["runtime"], system: string, a: string, b: string) {
  const request = GenerateModelCompletionRequestSchema.parse(runtime.buildRequest(a, b));
  return { ...request, messages: request.messages.map(message =>
    message.role === "system" ? { ...message, content: system } : message) };
}

export function matrixReading(reply: GenerateModelCompletionResponse, explanation: MatrixResult["explanation"],
  occurrence: { request_sha256: string; wall_ms: number }): Reading {
  const choice = reply.choices[0];
  const held = {
    ...occurrence, finish: choice?.finish_reason ?? null,
    prompt_tokens: reply.usage?.prompt_tokens ?? null, completion_tokens: reply.usage?.completion_tokens ?? null,
    thought_tokens: reply.usage?.completion_tokens_details?.reasoning_tokens ?? null,
    thought_present: Boolean(choice?.message.reasoning_content?.trim()),
  };
  const { verdict, reason } = readChatVerdict(reply, explanation);
  if (verdict !== null) return { state: "accepted", ...held, verdict, reason };
  const content = readChatContent(reply);
  const note = content && typeof content === "object" && "reason" in content ? content.reason : null;
  const refusal = held.finish !== "stop" ? "finish"
    : typeof note === "string" && (/[^\x20-\x7e]/u.test(note) || !note.trim()) ? "reason_characters" : "answer_shape";
  return { state: "invalid", ...held, refusal };
}

async function ask(
  client: Serving["client"], request: GenerateModelCompletionRequest, explanation: MatrixResult["explanation"],
  timeoutMs: number, signal: AbortSignal,
): Promise<Reading> {
  const request_sha256 = shaText(JSON.stringify(request));
  const start = performance.now();
  const clock = AbortSignal.timeout(timeoutMs);
  let reply;
  try {
    reply = await client.complete(request, AbortSignal.any([signal, clock]));
  } catch (error) {
    const timeout = signal.aborted || clock.aborted || (error instanceof ServingApiError && error.code === "MODEL_TIMED_OUT");
    return { state: timeout ? "timeout" : "transport_error", request_sha256, wall_ms: performance.now() - start };
  }
  return matrixReading(reply, explanation, { request_sha256, wall_ms: performance.now() - start });
}

export async function measureCanaryMatrix(options: {
  input: MatrixInput; phase: MatrixPhase; model: string; shard: number;
  config: string; output: string; host: MatrixResult["host"];
  runId: string; attempt: number; signal: AbortSignal;
}) {
  const { input, model, phase, shard, host, signal } = options;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(input.settings.capture_minutes * 60_000)]);
  const schedule = matrixSchedule(input, phase, shard);
  const { runtime, client, binding } = await openSimilarityEvaluationServing({
    configDir: options.config, repoRoot: REPO_ROOT, signal: deadline,
  });
  if (runtime.preset.models_file !== selectMatrixModel(input, model).models_file) throw new Error("Wrong model served");
  const ready = await client.readiness();
  const explain = input.settings.explanation;
  const probe = requestFor(runtime, runtime.system, matrixProofPair.left, matrixProofPair.right);
  const context = runtime.effectiveServer["--ctx-size"] ?? runtime.effectiveServer["-c"];
  if (probe.max_tokens === undefined || ready.context_tokens !== context
    || probe.reasoning_budget_tokens !== input.settings.reasoning.budget_tokens || !runtime.judge.explanation.enabled
    || runtime.judge.explanation.max_chars !== explain.max_chars) throw new Error("Wrong comparison limits served");

  const arms = armsForPhase(phase);
  const sets = new Map<MatrixArm, { system: string; result: MatrixResult }>();
  const save = ({ result }: { result: MatrixResult }) =>
    writeMatrixFile(options.output, `${result.arm}.json`, matrixJson(admitMatrixResult(input, result)));
  for (const arm of arms) {
    const system = arm === "p0" ? runtime.system
      : await readSimilaritySystemPrompt(options.config, matrixPromptFile(arm), explain);
    const result = admitMatrixResult(input, {
      version: input.version, phase, model, arm, shard, run_id: options.runId, attempt: options.attempt, git_sha: input.git_sha,
      input_sha256: matrixInputDigest(input), model_observation: binding.model_observation, runtime: binding.llama_cpp_release,
      host, runner_image: process.env.ImageVersion ?? null, server: runtime.effectiveServer, context_tokens: ready.context_tokens,
      reasoning: input.settings.reasoning, explanation: explain, max_tokens: probe.max_tokens,
      prompt_sha256: shaText(system), grammar_sha256: runtime.stamp.grammar_digest, config_sha256: runtime.configSha256,
      proof: "not_run", slots: schedule.map(({ one, order }) => ({ case_id: one.id, order, reading: { state: "not_started" } })),
    });
    const set = { system, result };
    sets.set(arm, set);
    await save(set);
  }

  try {
    const close = runtime.model.reasoning_delimiters?.[1] ?? runtime.model.thinking_close;
    if (!close) throw new MatrixProofFailure("closing_marker");
    await proveMatrixThinking({ client, actual: probe, close, explanation: explain,
      probeBudget: input.settings.probe_budget_tokens, signal: deadline });
  } catch (error) {
    for (const set of sets.values()) {
      if (error instanceof MatrixProofFailure) set.result.proof = error.proof;
      await save(set);
    }
    throw error;
  }
  for (const set of sets.values()) { set.result.proof = "proved"; await save(set); }
  for (const [slot, { one, order, index }] of schedule.entries()) {
    const [a, b] = order === "ab" ? [one.left, one.right] : [one.right, one.left];
    for (let offset = 0; offset < arms.length; offset++) {
      if (deadline.aborted) return;
      const arm = arms[(offset + index + Number(order === "ba")) % arms.length]!;
      const set = sets.get(arm)!;
      const request = requestFor(runtime, set.system, a, b);
      set.result.slots[slot]!.reading = await ask(client, request, explain, runtime.timeoutMs, deadline);
      await save(set);
      writeEventLine({ event: "canary_matrix_reading", model, arm, case_id: one.id, order,
        state: set.result.slots[slot]!.reading.state });
    }
  }
}

if (import.meta.main) {
  const { values } = parseArgs({ options: {
    input: { type: "string" }, model: { type: "string" }, phase: { type: "string" }, shard: { type: "string" },
    config: { type: "string" }, output: { type: "string" }, host: { type: "string" },
  } });
  const { input, model, phase, shard, config, output, host } = values;
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    if (process.env.GITHUB_ACTIONS !== "true" || !input || !model || !phase || !shard || !config || !output || !host
      || !process.env.GITHUB_RUN_ID || !process.env.GITHUB_RUN_ATTEMPT) throw new Error("Comparison inference requires hosted CI inputs");
    await measureCanaryMatrix({
      input: CanaryMatrixInputSchema.parse(await Bun.file(input).json()), model, phase: MatrixPhaseSchema.parse(phase),
      shard: Number(shard), config, output, host: HostHardwareRowSchema.parse(await Bun.file(host).json()),
      runId: process.env.GITHUB_RUN_ID, attempt: Number(process.env.GITHUB_RUN_ATTEMPT), signal: stop.signal,
    });
  } catch (error) {
    writeEventLine({ event: "canary_matrix_failed", proof: error instanceof MatrixProofFailure ? error.proof : null,
      check: error instanceof MatrixProofFailure ? error.check : null,
      error: error instanceof Error ? error.name : "Error" });
    process.exitCode = 1;
  } finally {
    process.off("SIGTERM", cancel);
    process.off("SIGINT", cancel);
  }
}
