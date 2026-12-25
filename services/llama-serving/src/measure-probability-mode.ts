/** Measure the model's first-position probability window across constraint modes. */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { buildReasoningRequestFields } from "@idhazh/common-contracts/reasoning-request-fields";
import { SummarizerReasoningSchema } from "@idhazh/common-contracts/summarizer-reasoning";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { z } from "zod";
import { createBoundServingClient, SERVING_BINDING_ENV } from "./bind-serving-client";
import { ServingApiError } from "./declare-serving-api";
import type { GenerateModelCompletionRequest, GenerateModelCompletionResponse } from "./declare-serving-api";
import { readServingConfigFile, readServingPreset } from "./load-serving-settings";
import { requireMatchingModelObservation } from "./resolve-model-observation";

// Fixed probe inputs, shared by every condition so only the constraint or reporting mode changes.
const WORDS = ["YES", "NO", "UNCLEAR"];
const GRAMMAR = `root ::= ${WORDS.map(word => JSON.stringify(word)).join(" | ")}`;
const ANSWER_SCHEMA = { type: "string", enum: WORDS };
const MESSAGES = [
  { role: "system", content: "Answer with one word: YES, NO or UNCLEAR." },
  { role: "user", content: "A: Example Lab publishes a smaller inference model.\n"
    + "B: Example Lab releases a compact model under a permissive licence.\n"
    + "Are these the same story?" },
] satisfies GenerateModelCompletionRequest["messages"];
const REPLY_TOKENS = 4;
const PRINTED_ALTERNATIVES = 5;
const RunCount = z.coerce.number().int().positive();
const MODE_SETTINGS = z.object({ summarizer_reasoning: SummarizerReasoningSchema.optional() });

type ProbabilityPosition = NonNullable<GenerateModelCompletionResponse["completion_probabilities"]>[number];

function describeToken(token: ProbabilityPosition | undefined) {
  if (token?.token === undefined) return null;
  return {
    token: token.token,
    logprob: token.logprob ?? null,
    prob: token.prob ?? null,
    ...(token.id === undefined ? {} : { id: token.id }),
    ...(token.bytes === undefined ? {} : { bytes: token.bytes }),
  };
}

export function readProbabilityWindow(reply: GenerateModelCompletionResponse) {
  const choice = reply.choices[0]!;
  const position = choice.logprobs?.content?.[0] ?? reply.completion_probabilities?.[0];
  const alternatives = position?.top_probs ?? position?.top_logprobs ?? [];
  const mass = alternatives.reduce((total, entry) => {
    if (entry.prob !== undefined) return total + entry.prob;
    if (entry.logprob !== undefined) return total + Math.exp(entry.logprob);
    throw new Error("The runtime returned an alternative without a probability");
  }, 0);
  return {
    content: choice.message.content ?? null,
    returned: alternatives.length,
    selected: describeToken(position),
    entries: alternatives.slice(0, PRINTED_ALTERNATIVES).map(describeToken),
    mass: Number(mass.toFixed(6)),
    illegal_in_window: [...new Set(alternatives.flatMap(({ token }) => {
      const literal = token.trim();
      return literal && WORDS.some(word => word.startsWith(literal)) ? [] : [token];
    }))].sort(),
  };
}

export function buildProbabilityRequest(input: {
  model: string;
  template: GenerateModelCompletionRequest["chat_template_kwargs"];
  alternatives: number;
  postSampling: boolean;
  constrained: boolean;
}): GenerateModelCompletionRequest {
  return {
    model: input.model,
    messages: MESSAGES,
    chat_template_kwargs: input.template,
    temperature: 0,
    top_p: 1,
    seed: 0,
    max_tokens: REPLY_TOKENS,
    stream: false,
    cache_prompt: true,
    logprobs: true,
    top_logprobs: input.alternatives,
    post_sampling_probs: input.postSampling,
    ...(!input.constrained ? {} : input.template?.enable_thinking
      ? { response_format: {
        type: "json_schema",
        json_schema: { name: "verdict", strict: true, schema: ANSWER_SCHEMA },
      } }
      : { grammar: GRAMMAR }),
  };
}

async function main(root: string, args: string[], signal: AbortSignal) {
  const { values } = parseArgs({
    args, options: {
      "config-root": { type: "string", default: "config" },
      runs: { type: "string", default: "3" },
      alternatives: { type: "string", default: "25" },
      out: { type: "string" },
    },
  });
  const runs = RunCount.parse(values.runs);
  const alternatives = RunCount.parse(values.alternatives);
  const { client, binding } = createBoundServingClient({ root, signal });
  const configRoot = resolve(root, values["config-root"]);
  const authorityRoot = join(root, "config");
  const preset = await readServingPreset({
    configRoot, authorityRoot, modelsFile: binding.model_observation.models_file,
  });
  const observation = requireMatchingModelObservation(preset, binding.model_observation);
  const primary = observation.files[0];
  const ready = await client.readiness();
  if (ready.model_id !== observation.model_id || ready.preset_sha256 !== observation.preset_sha256
    || ready.weights_sha256 !== primary.content_id.digest || ready.runtime_build !== binding.llama_cpp_release.build) {
    throw new Error("Probability instrument is not bound to the verified model");
  }
  const { json } = await readServingConfigFile(configRoot, "idhazh.json");
  const reasoning = MODE_SETTINGS.parse(json).summarizer_reasoning?.mode;
  const { entry } = preset;
  if (reasoning === "on" && entry.thinking_close === null) {
    throw new Error("The selected preset does not declare reasoning support");
  }
  const thinking = reasoning === "on" || (reasoning === undefined && entry.thinking_close !== null);
  const { chat_template_kwargs: template } = buildReasoningRequestFields({
    chatTemplateKwargs: entry.chat_template_kwargs, thinking,
  });
  let readingBytes = 0;
  async function measure(postSampling: boolean, constrained: boolean) {
    const reply = await client.complete(buildProbabilityRequest({
      model: ready.model_id, template, alternatives, postSampling, constrained,
    }), signal);
    const reading = readProbabilityWindow(reply);
    readingBytes += Buffer.byteLength(JSON.stringify(reading));
    if (readingBytes > binding.limits.max_response_bytes) {
      throw new Error("Private probability report exceeds the job's response byte limit");
    }
    return reading;
  }
  async function condition(postSampling: boolean) {
    const samples = [];
    for (let index = 0; index < runs; index++) samples.push(await measure(postSampling, true));
    return samples;
  }
  const report = {
    weights: primary.file,
    sha256: primary.content_id.digest,
    asked_n_probs: alternatives,
    runs,
    load_s: null,
    build_info: ready.runtime_build,
    grammar: thinking ? JSON.stringify(ANSWER_SCHEMA) : GRAMMAR,
    "post_sampling_probs=False": await condition(false),
    "post_sampling_probs=True": await condition(true),
    no_grammar: await measure(false, false),
  };
  const body = `${JSON.stringify(report, null, 2)}\n`;
  if (Buffer.byteLength(body) > binding.limits.max_response_bytes) {
    throw new Error("Private probability report exceeds the job's response byte limit");
  }
  if (values.out !== undefined) {
    await mkdir(dirname(values.out), { recursive: true });
    await writeFile(values.out, body, "utf8");
  }
  process.stdout.write(body);
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await main(process.cwd(), process.argv.slice(2), cancellation.signal);
  } catch (error) {
    const code = error instanceof ServingApiError ? ` (${error.code})` : "";
    writeLogLine(process.env[SERVING_BINDING_ENV] === undefined
      ? "Probability reading unavailable: run inside the job-local llama serving task."
      : `Probability reading unavailable${code}: check the selected preset and serving events.`);
    process.exitCode = 1;
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}
