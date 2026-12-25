/** Record the verified configuration and article-free digest request definitions. */
import { createHash } from "node:crypto";
import { arch, platform } from "node:os";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { PipelineInputsSchema } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import type { PipelineInputs } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import type { Article } from "@idhazh/common-contracts/schemas/article";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { buildDigestStaticRequestDefinitions } from "./digest-model-exchange";
import type { DigestModelExchange } from "./digest-model-exchange";
import {
  deriveDigestTurnMarkers,
  digestTurnMarkersSha256,
} from "./derive-digest-turn-markers";
import type { DigestTurnMarkers } from "./derive-digest-turn-markers";
import { serializeDigestWorkerJson } from "./serialize-digest-worker-json";
import { reportDigestWorkBudget } from "./report-digest-work-budget";
import type { DigestItemHealthMeasurements } from "./build-digest-item-health-row";
import { digestMeasurementToken } from "./record-digest-item-timing";
import { renderDigestPrompt } from "./count-digest-prompt-tokens";
import { requireDigestReadiness } from "./read-digest-serving-model";

const UNRECORDED_TEMPLATE = "chat-template-not-recorded";
const SET_FLAG = "set";
const RUNTIME_DEFAULT = "runtime-default";

const AppSettingsSchema = z.object({
  extract: z.object({ truncation_cap_tokens: z.number().int().positive() }),
});

const PositiveIntegerSchema = z.number().int().positive().safe();
const SamplingValueSchema = z.union([
  z.string(),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
const ServerValueSchema = z.union([
  z.string(),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);

const ServerSettingAliases = {
  n_ctx: ["--ctx-size", "-c"],
  n_batch: ["--batch-size", "-b"],
  n_ubatch: ["--ubatch-size", "-ub"],
  n_threads: ["--threads", "-t"],
} as const;

const RuntimeFlagAliases = [
  ["-ctk", ["-ctk", "--cache-type-k"]],
  ["-ctv", ["-ctv", "--cache-type-v"]],
  ["-fa", ["-fa", "--flash-attn"]],
  ["-np", ["-np", "--parallel"]],
  ["-tb", ["-tb", "--threads-batch"]],
  ["-cms", ["-cms", "--checkpoint-min-step"]],
  ["-ctxcp", ["-ctxcp", "--ctx-checkpoints"]],
  ["-cram", ["-cram", "--cache-ram"]],
  ["--cache-prompt", ["--cache-prompt"]],
  ["--no-cache-prompt", ["--no-cache-prompt"]],
  ["-sps", ["-sps", "--slot-prompt-similarity"]],
  ["--jinja", ["--jinja"]],
  ["--no-jinja", ["--no-jinja"]],
  ["--reasoning-preserve", ["--reasoning-preserve"]],
  ["--no-reasoning-preserve", ["--no-reasoning-preserve"]],
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

function pythonFixedFour(value: number): string {
  const buffer = new ArrayBuffer(8);
  const bits = new DataView(buffer);
  bits.setFloat64(0, value);
  const high = bits.getUint32(0);
  const low = bits.getUint32(4);
  const negative = (high >>> 31) === 1;
  const exponent = (high >>> 20) & 0x7ff;
  let significand = (BigInt(high & 0xfffff) << 32n) | BigInt(low);
  if (exponent !== 0) significand |= 1n << 52n;
  const shift = (exponent === 0 ? -1022 : exponent - 1023) - 52;
  const numerator = significand * 10000n;
  let rounded: bigint;
  if (shift >= 0) {
    rounded = numerator << BigInt(shift);
  } else {
    const denominator = 1n << BigInt(-shift);
    rounded = numerator / denominator;
    const remainder = numerator % denominator;
    if (remainder * 2n > denominator || (remainder * 2n === denominator && rounded % 2n !== 0n)) {
      rounded += 1n;
    }
  }
  const digits = rounded.toString().padStart(5, "0");
  return `${negative ? "-" : ""}${digits.slice(0, -4)}.${digits.slice(-4)}`;
}

/**
 * Keep the original JSON number kind; Python records 0 and 0.0 differently.
 * The server receives JavaScript numbers, so unsafe JSON integers are refused.
 */
function parseModelWithNumberSources(modelText: string): {
  model: Record<string, unknown>;
  sources: WeakMap<object, Map<string, string>>;
} {
  const sources = new WeakMap<object, Map<string, string>>();
  const parseWithSource = JSON.parse as (
    text: string,
    reviver: (this: object, key: string, value: unknown, context?: { source?: string }) => unknown,
  ) => unknown;
  const model = parseWithSource(modelText, function (key, value, context) {
    if (typeof value === "number") {
      if (typeof context?.source !== "string") {
        throw new Error("Digest inputs require JSON.parse numeric source support for legacy spelling");
      }
      const entries = sources.get(this) ?? new Map<string, string>();
      entries.set(key, context.source);
      sources.set(this, entries);
    }
    return value;
  });
  if (!isRecord(model)) throw new Error("Digest model configuration must be a JSON object");
  return { model, sources };
}

function spellSampling(
  model: Record<string, unknown>,
  sources: WeakMap<object, Map<string, string>>,
): Record<string, string> {
  if (!isRecord(model.summarizer) || !isRecord(model.summarizer.sampling)) {
    throw new Error("Digest model configuration has no sampling block");
  }
  const sampling = model.summarizer.sampling;
  return Object.fromEntries(Object.entries(sampling).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([name, value]) => {
      const parsed = SamplingValueSchema.parse(value);
      if (parsed === null) return [name, "None"];
      if (typeof parsed === "boolean") return [name, parsed ? "True" : "False"];
      if (typeof parsed === "string") return [name, parsed];
      const source = sources.get(sampling)?.get(name);
      if (source === undefined) throw new Error(`Digest sampling ${name} has no original numeric spelling`);
      if (/[.eE]/u.test(source)) return [name, pythonFixedFour(parsed)];
      if (!Number.isSafeInteger(parsed)) {
        throw new Error(`Digest sampling ${name} is an unsafe JSON integer`);
      }
      return [name, String(parsed)];
    }));
}

export function spellDigestSampling(modelText: string): Record<string, string> {
  const { model, sources } = parseModelWithNumberSources(modelText);
  return spellSampling(model, sources);
}

function pythonFloatString(value: number): string {
  if (Object.is(value, -0)) return "-0.0";
  if (value === 0) return "0.0";
  const negative = value < 0;
  const [mantissa, exponentText] = Math.abs(value).toString().split("e");
  const exponentOffset = exponentText === undefined ? 0 : Number(exponentText);
  const dot = mantissa!.indexOf(".");
  const decimalPosition = dot < 0 ? mantissa!.length : dot;
  const rawDigits = mantissa!.replace(".", "");
  const first = rawDigits.search(/[1-9]/u);
  const exponent = exponentOffset + decimalPosition - first - 1;
  const digits = rawDigits.slice(first).replace(/0+$/u, "");
  let text: string;
  if (exponent < -4 || exponent >= 16) {
    const significand = digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`;
    const sign = exponent < 0 ? "-" : "+";
    text = `${significand}e${sign}${String(Math.abs(exponent)).padStart(2, "0")}`;
  } else {
    const decimal = exponent + 1;
    if (decimal <= 0) text = `0.${"0".repeat(-decimal)}${digits}`;
    else if (decimal >= digits.length) text = `${digits}${"0".repeat(decimal - digits.length)}.0`;
    else text = `${digits.slice(0, decimal)}.${digits.slice(decimal)}`;
  }
  return negative ? `-${text}` : text;
}

function serverFlagSpelling(value: unknown, source: string | undefined, flag: string): string {
  const parsed = ServerValueSchema.parse(value);
  if (parsed === null) return SET_FLAG;
  if (typeof parsed === "boolean") return parsed ? "True" : "False";
  if (typeof parsed === "number") {
    if (source === undefined) throw new Error(`Digest server flag ${flag} has no original numeric spelling`);
    if (/[.eE]/u.test(source)) return pythonFloatString(parsed);
    if (!Number.isSafeInteger(parsed)) throw new Error(`Digest server flag ${flag} is an unsafe JSON integer`);
  }
  return String(parsed);
}

function readUniqueSetting(
  server: Record<string, unknown>,
  name: keyof typeof ServerSettingAliases,
): number {
  const supplied = ServerSettingAliases[name].filter(key => Object.hasOwn(server, key));
  if (supplied.length !== 1) {
    throw new Error(`Digest model configuration must declare exactly one spelling of ${name}`);
  }
  return PositiveIntegerSchema.parse(ServerValueSchema.parse(server[supplied[0]!]));
}

function runtimeFlagSpelling(
  server: Record<string, unknown>,
  sources: WeakMap<object, Map<string, string>>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, aliases] of RuntimeFlagAliases) {
    const supplied = aliases.filter(key => Object.hasOwn(server, key));
    if (supplied.length > 1) {
      throw new Error(`Digest model configuration declares multiple spellings of ${name}`);
    }
    if (supplied.length === 0) {
      result[name] = RUNTIME_DEFAULT;
      continue;
    }
    const value = ServerValueSchema.parse(server[supplied[0]!]);
    result[name] = serverFlagSpelling(value, sources.get(server)?.get(supplied[0]!), name);
  }
  for (const pair of [
    ["--cache-prompt", "--no-cache-prompt"],
    ["--jinja", "--no-jinja"],
    ["--reasoning-preserve", "--no-reasoning-preserve"],
  ]) {
    const positive = pair[0]!;
    const negative = pair[1]!;
    if (Object.hasOwn(server, positive) && Object.hasOwn(server, negative)) {
      throw new Error(`Digest model configuration enables opposing server switches ${positive} and ${negative}`);
    }
  }
  return result;
}

export function spellDigestRuntimeFlags(modelText: string): Record<string, string> {
  const { model, sources } = parseModelWithNumberSources(modelText);
  if (!isRecord(model.summarizer) || !isRecord(model.summarizer.server)) {
    throw new Error("Digest model configuration has no server block");
  }
  return runtimeFlagSpelling(model.summarizer.server, sources);
}

function runnerClass(environment: Record<string, string | undefined>): string {
  const inActions = environment.GITHUB_ACTIONS === "true";
  const where = environment.RUNNER_ENVIRONMENT || (inActions ? "github" : "local");
  const system = environment.RUNNER_OS || platform() || "unknown";
  const machine = environment.RUNNER_ARCH || arch() || "unknown";
  return `${where}/${system}/${machine}`.toLowerCase();
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Build the shard manifest from the loaded model, its own server observations,
 * the derived turn envelope, and the article-free native request definitions.
 */
export async function buildDigestPipelineInputs(input: {
  root: string;
  configDirectory?: string;
  exchange: DigestModelExchange;
  articles: readonly Article[];
  signal: AbortSignal;
  environment?: Record<string, string | undefined>;
  reportPromptBudget?: boolean;
  onTurnMarkers?: (markers: DigestTurnMarkers) => void;
  onRuntimeFacts?: (facts: DigestItemHealthMeasurements) => void;
}): Promise<PipelineInputs> {
  if (input.articles.length === 0) throw new Error("Digest pipeline inputs require a planned shard article");
  const configRoot = input.configDirectory ?? join(input.root, "config");
  const app = AppSettingsSchema.parse(await readJson(join(configRoot, "idhazh.json")));
  const { runtime, client } = input.exchange;
  const modelText = await readFile(join(configRoot, runtime.modelsFile), "utf8");
  if (sha256(modelText) !== runtime.presetSha256) throw new Error("Digest preset changed after serving admission");
  const { model: rawModel, sources: numberSources } = parseModelWithNumberSources(modelText);
  const rawSummarizer = isRecord(rawModel) && isRecord(rawModel.summarizer)
    ? rawModel.summarizer
    : undefined;
  if (rawSummarizer === undefined) throw new Error("Digest model configuration has no summarizer entry");
  if (!isRecord(rawSummarizer.server)) throw new Error("Digest model configuration has no server block");
  const articles = input.articles.map(article => ArticleSchema.parse(article));
  const extractorVersions = new Set(articles.map(article => article.extractor_version));
  const sanitizerVersions = new Set(articles.map(article => article.sanitizer_version));
  if (extractorVersions.size !== 1 || sanitizerVersions.size !== 1) {
    throw new Error("Digest shard articles must share one extractor and sanitizer version");
  }
  input.signal.throwIfAborted();
  const ready = requireDigestReadiness(runtime, await client.readiness());
  input.exchange.contextWindowTokens = ready.context_tokens;
  const chatTemplate = ready.chat_template || UNRECORDED_TEMPLATE;
  const markers = await deriveDigestTurnMarkers({
    chatTemplateKwargs: runtime.chatTemplateKwargs, thinkingClose: runtime.thinkingClose, client,
    signal: input.signal,
  });
  input.onTurnMarkers?.(markers);
  const definitions = buildDigestStaticRequestDefinitions(input.exchange);
  if (definitions.promptVariants.length === 0 || definitions.promptVariants.length !== definitions.schemas.length) {
    throw new Error("Digest exchange returned incomplete article-free request definitions");
  }
  const renderedPrompts: string[] = [];
  for (const messages of definitions.promptVariants) {
    renderedPrompts.push(await renderDigestPrompt({
      client, messages, chatTemplateKwargs: runtime.chatTemplateKwargs,
      signal: input.signal,
    }));
  }
  if (input.reportPromptBudget) {
    try {
      await reportDigestWorkBudget({
        exchange: input.exchange, windowTokens: ready.context_tokens, prompts: renderedPrompts,
        articleTokens: app.extract.truncation_cap_tokens, signal: input.signal,
      });
    } catch {
      input.signal.throwIfAborted();
      writeEventLine({ event: "digest_prompt_budget_unavailable" });
    }
  }
  const environment = input.environment ?? process.env;
  const inputs = {
    model_sha256: runtime.modelSha256,
    model_observation: runtime.observation,
    quantisation: runtime.quantisation,
    runtime_build: runtime.runtimeBuild,
    chat_template_sha256: sha256(chatTemplate),
    prompt_sha256: sha256(serializeDigestWorkerJson(renderedPrompts)),
    turn_markers_sha256: digestTurnMarkersSha256(markers),
    output_schema_sha256: sha256(serializeDigestWorkerJson(definitions.schemas)),
    truncation_cap_tokens: app.extract.truncation_cap_tokens,
    sampling: spellSampling(rawModel, numberSources),
    runtime_flags: runtimeFlagSpelling(rawSummarizer.server, numberSources),
    n_ctx: readUniqueSetting(runtime.server, "n_ctx"),
    n_batch: readUniqueSetting(runtime.server, "n_batch"),
    n_ubatch: readUniqueSetting(runtime.server, "n_ubatch"),
    n_threads: readUniqueSetting(runtime.server, "n_threads"),
    runner_class: runnerClass(environment),
    extractor_version: articles[0]!.extractor_version,
    sanitizer_version: articles[0]!.sanitizer_version,
  };
  const validated = PipelineInputsSchema.parse(inputs);
  if (input.onRuntimeFacts !== undefined) {
    const parallel = runtime.server["--parallel"] ?? runtime.server["-np"];
    const loadMode = runtime.server["--load-mode"] ?? runtime.server["-lm"];
    const temperature = typeof runtime.sampling.temperature === "number" && runtime.sampling.temperature >= 0
      ? runtime.sampling.temperature : null;
    input.onRuntimeFacts({
      model_quantisation: digestMeasurementToken(validated.quantisation),
      n_ctx_configured: validated.n_ctx, n_threads: validated.n_threads, n_batch: validated.n_batch,
      n_parallel: typeof parallel === "number" && Number.isSafeInteger(parallel) && parallel > 0 ? parallel : null,
      weights_pinned: typeof loadMode === "string" ? ["mlock", "mmap+mlock"].includes(loadMode) : null,
      temperature,
    });
  }
  return validated;
}
