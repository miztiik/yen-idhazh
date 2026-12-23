/** Build the configured summary and source-only chart requests. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { untrustedBlock } from "@idhazh/common-contracts/source-text";
import { SummarizerReasoningSchema } from "@idhazh/common-contracts/summarizer-reasoning";
import {
  defaultModelTransport,
  GuardrailsModelFileSchema,
  loadActiveModelRuntime,
  ModelHttpError,
  ModelResponseError,
} from "@idhazh/model-guardrails/model-runtime";
import type {
  ActiveModelRuntime,
  ModelTransport,
} from "@idhazh/model-guardrails/model-runtime";
import { VisualsConfigSchema } from "@idhazh/visuals";
import type { VisualType, VisualsConfig } from "@idhazh/visuals";
import type { Article } from "@idhazh/common-contracts/schemas/article";
import { classifyDigestConnectionFailure } from "./classify-digest-connection-failure";
import { countDigestPromptTokens } from "./count-digest-prompt-tokens";
import {
  digestCandidateBlock,
} from "./prepare-digest-visual-candidates";
import type { DigestVisualCandidate } from "./prepare-digest-visual-candidates";
import { splitDigestSourceWords } from "./prepare-digest-shard-articles";
import { readDigestVisualCompletion } from "./read-digest-visual-completion";
import type {
  DigestCaptureFacts, DigestModelCall, DigestModelCallObservation, DigestModelReadings,
} from "./measure-digest-model-calls";
import {
  DIGEST_VISUAL_MODEL_REASON_MAX_WORDS,
  digestConfiguredVisualForms,
  digestGeneralVisualReplySchema,
  digestSupportedVisualForms,
  digestVisualReplySchema,
} from "./prepare-digest-visual-plan";

const SummarizeSettingsSchema = z.strictObject({
  max_sentences_per_paragraph: z.int().positive(),
  max_title_words: z.int().positive(),
  max_verbatim_words: z.int().nonnegative(),
  min_sentences_per_paragraph: z.int().positive(),
  min_summary_chars: z.int().positive(),
  summary_share_of_source: z.number().positive().max(1),
  words_per_paragraph: z.int().positive(),
});

const DigestVisualElementSettingsSchema = z.strictObject({
  label_kinds: z.record(z.string(), z.enum(["entity", "place", "not_quantity"])),
  max_per_article: z.int().positive(),
});

const PromptFilesSchema = z.object({
  classify_digest_editorial: z.string().min(1),
  plan_visual: z.string().min(1),
  request_summary_length: z.string().min(1),
  write_digest_summary: z.string().min(1),
});

const ArticleKindSchema = z.object({
  id: z.string().min(1),
  definition: z.string(),
  status: z.string(),
  opens_stance_gate: z.boolean(),
});
const TaxonomySchema = z.object({
  article_kinds: z.array(ArticleKindSchema),
  sentiments: z.array(z.object({
    id: z.string().min(1),
    definition: z.string(),
    status: z.string(),
  })),
  stance_axes: z.array(z.object({
    id: z.string().min(1),
    question: z.string(),
    decline_id: z.string().min(1),
    poles: z.array(z.object({
      id: z.string().min(1),
      definition: z.string(),
    })),
    status: z.string(),
  })),
});

const DigestAppSettingsSchema = z.object({
  model_server: z.object({ base_url: z.string().url() }),
  models_file: z.string().regex(/^models\/[a-z0-9]+(?:[.-][a-z0-9]+)*\.json$/),
  summarizer_reasoning: SummarizerReasoningSchema.optional(),
  prompt_files: PromptFilesSchema,
  summarize: SummarizeSettingsSchema,
  elements: DigestVisualElementSettingsSchema,
  visuals: VisualsConfigSchema,
});

const ChatCompletionSchema = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullish(),
    message: z.object({
      content: z.string().nullable(),
      reasoning_content: z.string().nullish(),
    }),
  })).min(1),
  usage: z.object({
    prompt_tokens: z.int().nonnegative().optional(),
    completion_tokens: z.int().nonnegative().optional(),
  }).optional(),
  timings: z.object({
    prompt_ms: z.number().finite().nonnegative().optional(),
    predicted_ms: z.number().finite().nonnegative().optional(),
    cache_n: z.int().nonnegative().optional(),
  }).optional(),
}).passthrough();

const DEFAULT_MODEL_RESPONSE_TOKENS = 8192;

export type DigestModelReply = {
  content: string;
  reasoning_content: string | null;
  finish_reason: string | null;
  prompt_tokens: number;
  completion_tokens: number;
  prefill_ms: number;
  decode_ms: number;
  cached_tokens: number;
};

export type DigestModelExchange = {
  runtime: ActiveModelRuntime;
  summarize: z.infer<typeof SummarizeSettingsSchema>;
  elements: z.infer<typeof DigestVisualElementSettingsSchema>;
  visuals: VisualsConfig;
  taxonomy: ActiveTaxonomy;
  summarySystem: string;
  summaryLengthTemplate: string;
  planVisualTemplate: string;
  transport: ModelTransport;
  contextWindowTokens?: number;
  reportPromptCount?: (entry: DigestPromptCount, warning: boolean) => void;
  onModelCall?: (input: {
    article: Article;
    call: DigestModelCall;
    payload: Record<string, unknown>;
    reply?: DigestModelReply;
  }) => Promise<DigestCaptureFacts | void>;
  observeModelCall?: (observation: DigestModelCallObservation) => void;
  startModelCall?: (call: DigestModelCall) => (() => void) | undefined;
  reportModelCall?: (observation: DigestModelCallObservation, capture: DigestCaptureFacts | undefined) => void;
};

type DigestPromptCount = {
  event: string;
  item_id: string;
  counted_prompt_tokens: number;
  reported_prompt_tokens: number | null;
  window_tokens: number;
  room_tokens: number;
  count_ms: number;
  generation_ms: number;
};

type ActiveTaxonomy = {
  article_kinds: z.infer<typeof ArticleKindSchema>[];
  sentiments: { id: string; definition: string }[];
  stance_axes: {
    id: string;
    question: string;
    decline_id: string;
    poles: { id: string; definition: string }[];
  }[];
};

export type DigestModelFailureCode =
  | "model_unreachable"
  | "model_refused"
  | "model_timed_out"
  | "context_exceeded"
  | "output_truncated"
  | "bad_shape";

export class DigestModelExchangeError extends Error {
  constructor(
    readonly code: DigestModelFailureCode,
    message: string,
    readonly reply?: DigestModelReply,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.name = "DigestModelExchangeError";
  }
}

function renderTemplate(template: string, values: Record<string, string | number>): string {
  return template.replace(/\$([a-z][a-z0-9_]*)/giu, (_match, key: string) => {
    if (!Object.hasOwn(values, key)) throw new Error(`Digest prompt has an unknown placeholder ${key}`);
    return String(values[key]);
  });
}

function stringEnum(values: string[]): z.ZodType<string> {
  const [first, ...rest] = values;
  if (first === undefined) throw new Error("A digest model schema requires a non-empty vocabulary");
  return z.enum([first, ...rest] as [string, ...string[]]);
}

function safePromptPath(value: string): string {
  if (value.includes("\\") || value.startsWith("/") || value.split("/").some(part =>
    part === "" || part === "." || part === ".."
  )) throw new Error("Digest prompt path must be a safe config-relative path");
  return value;
}

function validateModelAddress(value: string): void {
  const address = new URL(value);
  if (
    address.protocol !== "http:"
    || address.hostname !== "127.0.0.1"
    || address.username !== ""
    || address.password !== ""
    || address.pathname !== "/"
    || address.search !== ""
    || address.hash !== ""
  ) throw new Error("Digest model traffic must use the committed loopback model address");
}

export function digestCachePrompt(server: Record<string, unknown>): boolean {
  return !Object.hasOwn(server, "--no-cache-prompt");
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

function activeTaxonomy(raw: unknown): ActiveTaxonomy {
  const parsed = TaxonomySchema.parse(raw);
  const article_kinds = parsed.article_kinds.filter(entry => entry.status === "active");
  const sentiments = parsed.sentiments.filter(entry => entry.status === "active");
  const stance_axes = parsed.stance_axes.filter(entry => entry.status === "active");
  return {
    article_kinds,
    sentiments,
    stance_axes: stance_axes.map(({ id, question, decline_id, poles }) => ({
      id, question, decline_id, poles,
    })),
  };
}

function renderClassificationBlock(template: string, taxonomy: ActiveTaxonomy): string {
  if (!taxonomy.article_kinds.length || !taxonomy.sentiments.length || !taxonomy.stance_axes.length) {
    return "";
  }
  return renderTemplate(template, {
    article_kinds: taxonomy.article_kinds.map(entry => `- ${entry.id}: ${entry.definition}`).join("\n"),
    sentiments: taxonomy.sentiments.map(entry => `- ${entry.id}: ${entry.definition}`).join("\n"),
    stance_axes: taxonomy.stance_axes.map(axis =>
      `- ${axis.id} (${axis.question}): ${axis.poles.map(pole =>
        `${pole.id}: ${pole.definition}`
      ).join("; ")} (else ${axis.decline_id})`
    ).join("\n"),
    stance_questions: taxonomy.stance_axes.map(axis =>
      `- ${axis.id}: ${axis.question} (else ${axis.decline_id})`
    ).join("\n"),
  });
}

function summaryReplySchema(taxonomy: ActiveTaxonomy) {
  if (!taxonomy.article_kinds.length || !taxonomy.sentiments.length || !taxonomy.stance_axes.length) {
    return z.strictObject({
      title: z.string().min(1),
      summary: z.string().min(1),
    });
  }
  const stance = Object.fromEntries(taxonomy.stance_axes.map(axis => [
    axis.id,
    stringEnum([...axis.poles.map(pole => pole.id), axis.decline_id]),
  ]));
  return z.strictObject({
    title: z.string().min(1),
    summary: z.string().min(1),
    classification: z.strictObject({
      article_kind: stringEnum(taxonomy.article_kinds.map(entry => entry.id)),
      sentiment: stringEnum(taxonomy.sentiments.map(entry => entry.id)),
      stances: z.strictObject(stance),
    }),
  });
}

function schemaJson(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema) as Record<string, unknown>;
}

type DigestMessage = { role: "system" | "user"; content: string };

function digestMessages(exchange: DigestModelExchange, title: string, text: string, addendum = ""): DigestMessage[] {
  return [
    { role: "system", content: exchange.summarySystem },
    { role: "user", content: untrustedBlock(`Title:\n${title}\n\nThe item:\n${text}`) + addendum },
  ];
}

function visualAddendum(
  exchange: DigestModelExchange,
  forms: readonly VisualType[],
  candidates: readonly DigestVisualCandidate[],
): string {
  const instructions = renderTemplate(exchange.planVisualTemplate, {
    chart_types: forms.join(", "),
    model_reason_max_words: DIGEST_VISUAL_MODEL_REASON_MAX_WORDS,
  });
  return `\n\n${instructions}${digestCandidateBlock(candidates)}`;
}

/** Ask for a share of the source's words, in paragraphs of a readable size. */
function summaryLengthLine(exchange: DigestModelExchange, sourceWords: number): string {
  const { summary_share_of_source, words_per_paragraph } = exchange.summarize;
  const words = Math.max(1, Math.floor(summary_share_of_source * sourceWords + 0.5));
  const paragraphs = Math.max(1, Math.floor(words / words_per_paragraph + 0.5));
  return renderTemplate(exchange.summaryLengthTemplate, {
    ...exchange.summarize, summary_words: words, paragraphs,
  }).trim();
}

/** A source length no article reaches, so every length setting changes the stamped prompt. */
const STAMP_SOURCE_WORDS = 1_000_000;

export function buildDigestStaticRequestDefinitions(exchange: DigestModelExchange): {
  promptVariants: DigestMessage[][];
  schemas: Record<string, unknown>[];
} {
  const promptVariants = [
    digestMessages(exchange, "", "", `\n\n${summaryLengthLine(exchange, STAMP_SOURCE_WORDS)}`),
  ];
  const schemas = [schemaJson(summaryReplySchema(exchange.taxonomy))];
  const forms = exchange.visuals.enabled_kinds.includes("chart")
    ? digestConfiguredVisualForms(exchange.visuals.enabled_types)
    : [];
  if (forms.length > 0) {
    promptVariants.push(digestMessages(exchange, "", "", visualAddendum(exchange, forms, [])));
    schemas.push(schemaJson(digestGeneralVisualReplySchema({ forms, visuals: exchange.visuals })));
  }
  return { promptVariants, schemas };
}

function payloadFor(
  runtime: ActiveModelRuntime,
  messages: DigestMessage[],
  schemaName: string,
  schema: Record<string, unknown>,
  maxTokens: number,
) {
  const sampling = Object.fromEntries(Object.entries(runtime.sampling).filter(([key]) =>
    !["max_tokens", "n_predict", "json_schema", "grammar", "grammar_lazy", "grammar_triggers", "response_format"]
      .includes(key)
  ));
  return {
    ...sampling,
    max_tokens: maxTokens,
    model: runtime.modelId,
    messages,
    chat_template_kwargs: runtime.chatTemplateKwargs,
    stream: false,
    cache_prompt: runtime.cachePrompt,
    response_format: {
      type: "json_schema",
      json_schema: { name: schemaName, strict: true, schema },
    },
  };
}

function readModelReply(raw: unknown, modelId: string): { reply: DigestModelReply; readings: DigestModelReadings } {
  let response: z.infer<typeof ChatCompletionSchema>;
  try {
    response = ChatCompletionSchema.parse(raw);
  } catch (error) {
    throw new DigestModelExchangeError(
      "bad_shape",
      "Digest model returned a malformed completion",
      undefined,
      error,
    );
  }
  if ("model" in response && response.model !== modelId) {
    throw new DigestModelExchangeError(
      "bad_shape",
      "Digest model response identity differs from configuration",
    );
  }
  const choice = response.choices[0]!;
  const timings = response.timings;
  const reply: DigestModelReply = {
    content: choice.message.content ?? "",
    reasoning_content: choice.message.reasoning_content || null,
    finish_reason: choice.finish_reason ?? null,
    prompt_tokens: response.usage?.prompt_tokens ?? 0,
    completion_tokens: response.usage?.completion_tokens ?? 0,
    prefill_ms: Math.round(timings?.prompt_ms ?? 0),
    decode_ms: Math.round(timings?.predicted_ms ?? 0),
    cached_tokens: Math.min(timings?.cache_n ?? 0, response.usage?.prompt_tokens ?? 0),
  };
  return { reply, readings: {
    inputTokens: response.usage?.prompt_tokens ?? null,
    outputTokens: response.usage?.completion_tokens ?? null,
    cachedTokens: response.usage?.prompt_tokens === undefined || timings?.cache_n === undefined ? null : reply.cached_tokens,
    prefillMs: timings?.prompt_ms === undefined ? null : reply.prefill_ms,
    decodeMs: timings?.predicted_ms === undefined ? null : reply.decode_ms,
    finishReason: reply.finish_reason,
    replyChars: Array.from(reply.content).length,
    slotId: readOptionalCount(response.id_slot),
    kvTokensAtStart: readOptionalCount(response.tokens_cached),
    prefixShared: timings?.cache_n === undefined ? null : timings.cache_n > 0,
  } };
}

function readOptionalCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

async function sendCompletion(
  exchange: DigestModelExchange,
  payload: Record<string, unknown>,
  signal: AbortSignal,
  article: Article,
  call: DigestModelCall,
  count?: { tokens: number; elapsedMs: number; window: number },
): Promise<DigestModelReply> {
  signal.throwIfAborted();
  const budgetTokens = z.int().positive().parse(payload.max_tokens);
  const stopWaiting = exchange.startModelCall?.(call);
  const started = performance.now();
  let result: ReturnType<typeof readModelReply> | undefined;
  try {
    result = await sendCompletionRequest(exchange, payload, signal, count);
    signal.throwIfAborted();
    return result.reply;
  } finally {
    stopWaiting?.();
    const elapsedMs = Math.trunc(performance.now() - started);
    if (count !== undefined) {
      const reported = result?.readings.inputTokens ?? null;
      const mismatch = reported === null || reported !== count.tokens;
      const entry: DigestPromptCount = {
        event: mismatch ? "digest_prompt_count_mismatch" : "digest_prompt_count",
        item_id: article.item_id, counted_prompt_tokens: count.tokens,
        reported_prompt_tokens: reported, window_tokens: count.window,
        room_tokens: count.window - count.tokens, count_ms: count.elapsedMs, generation_ms: elapsedMs,
      };
      if (exchange.reportPromptCount !== undefined) exchange.reportPromptCount(entry, mismatch);
      else (mismatch ? console.warn : console.error)(JSON.stringify(entry));
    }
    const observation = {
      call, elapsedMs, readings: result?.readings ?? null, budgetTokens,
    };
    exchange.observeModelCall?.(observation);
    let capture: DigestCaptureFacts | undefined;
    try {
      capture = await exchange.onModelCall?.({ article, call, payload, reply: result?.reply }) ?? undefined;
    } catch {
      console.error(JSON.stringify({ event: "digest_private_capture_unavailable", call }));
    }
    exchange.reportModelCall?.(observation, capture);
  }
}

async function sendCompletionRequest(
  exchange: DigestModelExchange,
  payload: Record<string, unknown>,
  signal: AbortSignal,
  count?: { tokens: number; elapsedMs: number; window: number },
): Promise<ReturnType<typeof readModelReply>> {
  let raw: Record<string, unknown>;
  try {
    raw = await exchange.transport(
      `${exchange.runtime.baseUrl}/v1/chat/completions`,
      payload,
      exchange.runtime.timeoutMs,
      signal,
    );
  } catch (error) {
    throwDigestTransportFailure(error, signal, count);
  }
  return readModelReply(raw, exchange.runtime.modelId);
}

function throwDigestTransportFailure(
  error: unknown,
  signal: AbortSignal,
  count?: { tokens?: number; window: number },
): never {
  signal.throwIfAborted();
  if (error instanceof z.ZodError || error instanceof ModelResponseError) {
    throw new DigestModelExchangeError("bad_shape", "Digest model returned malformed data", undefined, error);
  }
  if (error instanceof DOMException && error.name === "TimeoutError") {
    throw new DigestModelExchangeError(
      "model_timed_out",
      "Digest model request timed out",
      undefined,
      error,
    );
  }
  if (error instanceof TypeError || classifyDigestConnectionFailure(error) !== undefined) {
    throw new DigestModelExchangeError(
      "model_unreachable",
      "Digest model did not answer",
      undefined,
      error,
    );
  }
  if (error instanceof Error && /^Model server returned HTTP \d{3}\b/u.test(error.message)) {
    if (count !== undefined && error instanceof ModelHttpError && error.status === 400 && error.context !== undefined) {
      const available = (value: number | null | undefined) => value === null || value === undefined
        ? "unavailable" : String(value);
      throw new DigestModelExchangeError(
        "context_exceeded",
        `refuser=server; counted_prompt_tokens=${available(count?.tokens)}; window_tokens=${available(count?.window)}; server_prompt_tokens=${available(error.context.promptTokens)}; server_window_tokens=${available(error.context.windowTokens)}`,
        undefined,
        error,
      );
    }
    throw new DigestModelExchangeError(
      "model_refused",
      "Digest model refused the request",
      undefined,
      error,
    );
  }
  throw error;
}

export async function createDigestModelExchange(
  root: string,
  transport: ModelTransport = defaultModelTransport,
  configRoot = join(root, "config"),
): Promise<DigestModelExchange> {
  const rawApp = await readJson(join(configRoot, "idhazh.json"));
  const app = DigestAppSettingsSchema.parse(rawApp);
  validateModelAddress(app.model_server.base_url);
  if (configRoot !== join(root, "config")) {
    const committed = DigestAppSettingsSchema.parse(await readJson(join(root, "config", "idhazh.json")));
    if (app.model_server.base_url !== committed.model_server.base_url) {
      throw new Error("Trial Digest model address differs from the committed destination");
    }
  }
  const taxonomy = activeTaxonomy(await readJson(join(configRoot, "taxonomy.json")));
  const summaryTemplate = await readFile(
    join(configRoot, safePromptPath(app.prompt_files.write_digest_summary)),
    "utf8",
  );
  const classificationTemplate = await readFile(
    join(configRoot, safePromptPath(app.prompt_files.classify_digest_editorial)),
    "utf8",
  );
  const planVisualTemplate = await readFile(
    join(configRoot, safePromptPath(app.prompt_files.plan_visual)),
    "utf8",
  );
  const summaryLengthTemplate = await readFile(
    join(configRoot, safePromptPath(app.prompt_files.request_summary_length)),
    "utf8",
  );
  const runtime = await loadActiveModelRuntime(
    configRoot,
    app.models_file,
    app.model_server.base_url,
    app.summarizer_reasoning,
  );
  const modelFile = GuardrailsModelFileSchema.parse(
    await readJson(join(configRoot, app.models_file)),
  );
  runtime.cachePrompt = digestCachePrompt(modelFile.summarizer.server);
  const maximum = runtime.sampling.max_tokens;
  if (maximum !== undefined && (
    typeof maximum !== "number" || !Number.isSafeInteger(maximum) || maximum < 1
  )) throw new Error("Configured digest max_tokens must be a positive integer");
  const classificationBlock = renderClassificationBlock(classificationTemplate, taxonomy);
  const summarySystem = renderTemplate(summaryTemplate, app.summarize)
    + (classificationBlock
      ? `\n\n${classificationBlock}`
      : "");
  return {
    runtime,
    summarize: app.summarize,
    elements: app.elements,
    visuals: app.visuals,
    taxonomy,
    summarySystem,
    summaryLengthTemplate,
    planVisualTemplate,
    transport,
  };
}

export function digestModelReplyLimit(exchange: DigestModelExchange): number {
  return Number(exchange.runtime.sampling.max_tokens ?? DEFAULT_MODEL_RESPONSE_TOKENS);
}

export function buildDigestSummaryRequest(input: {
  exchange: DigestModelExchange;
  article: Pick<Article, "title" | "text">;
}) {
  const schema = summaryReplySchema(input.exchange.taxonomy);
  const text = input.article.text ?? "";
  const length = summaryLengthLine(input.exchange, splitDigestSourceWords(text).length);
  return payloadFor(
    input.exchange.runtime,
    digestMessages(input.exchange, input.article.title ?? "", text, `\n\n${length}`),
    "digest_summary",
    schemaJson(schema),
    digestModelReplyLimit(input.exchange),
  );
}

export async function countDigestSummaryRequest(input: {
  exchange: DigestModelExchange;
  article: Pick<Article, "title" | "text">;
  signal: AbortSignal;
}) {
  const window = input.exchange.contextWindowTokens;
  if (!Number.isSafeInteger(window) || window === undefined || window <= 0) {
    throw new Error("Digest summary requires the live model slot context");
  }
  const payload = buildDigestSummaryRequest(input);
  const started = performance.now();
  let tokens: number;
  try {
    tokens = await countDigestPromptTokens({
      runtime: input.exchange.runtime, transport: input.exchange.transport, payload, signal: input.signal,
    });
  } catch (error) {
    throwDigestTransportFailure(error, input.signal, { window });
  }
  input.signal.throwIfAborted();
  return { payload, count: { tokens, window, elapsedMs: Math.trunc(performance.now() - started) } };
}

export type DigestSummaryAdmission = Awaited<ReturnType<typeof countDigestSummaryRequest>>
  | { error: DigestModelExchangeError };

export function refuseDigestSummaryWithoutRoom(
  { tokens, window }: { tokens: number; window: number }, detail?: string,
): DigestModelExchangeError {
  const reason = `refuser=worker; counted_prompt_tokens=${tokens}; window_tokens=${window}; room_tokens=${window - tokens}`;
  return new DigestModelExchangeError("context_exceeded", detail === undefined ? reason : `${reason}; ${detail}`);
}

export async function requestDigestSummary(input: {
  exchange: DigestModelExchange;
  article: z.infer<typeof ArticleSchema>;
  signal: AbortSignal;
  admission?: DigestSummaryAdmission;
}): Promise<{ reply: DigestModelReply; draft: unknown }> {
  input.signal.throwIfAborted();
  const admission = input.admission ?? await countDigestSummaryRequest(input);
  if ("error" in admission) throw admission.error;
  const { count, payload } = admission;
  const { window, tokens } = count;
  const room = window - tokens;
  const thinking = input.exchange.runtime.thinkingEnabled;
  if (!thinking && room <= 0) {
    throw refuseDigestSummaryWithoutRoom(count);
  }
  const reply = await sendCompletion(
    input.exchange,
    !thinking && room < payload.max_tokens ? { ...payload, max_tokens: room } : payload,
    input.signal,
    input.article,
    "summary",
    count,
  );
  if (reply.finish_reason !== "stop") {
    const code = reply.finish_reason === "length" ? "output_truncated" : "bad_shape";
    throw new DigestModelExchangeError(
      code,
      "Digest summary reply did not stop cleanly",
      reply,
    );
  }
  if (!input.exchange.runtime.thinkingEnabled && reply.reasoning_content !== null) {
    throw new DigestModelExchangeError(
      "bad_shape",
      "Digest model returned disabled reasoning",
      reply,
    );
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(reply.content);
  } catch (error) {
    throw new DigestModelExchangeError(
      "bad_shape",
      "Digest summary reply is not valid JSON",
      reply,
      error,
    );
  }
  try {
    return { reply, draft: summaryReplySchema(input.exchange.taxonomy).parse(decoded) };
  } catch (error) {
    throw new DigestModelExchangeError(
      "bad_shape",
      "Digest summary reply has an invalid shape",
      reply,
      error,
    );
  }
}

export function buildDigestVisualRequest(input: {
  exchange: DigestModelExchange;
  article: z.infer<typeof ArticleSchema>;
  candidates: readonly DigestVisualCandidate[];
}) {
  if (!input.exchange.visuals.enabled_kinds.includes("chart")) return undefined;
  const forms = digestSupportedVisualForms(input.exchange.visuals.enabled_types, input.candidates);
  if (forms.length === 0) return undefined;
  const schema = digestVisualReplySchema({
    forms,
    candidates: input.candidates,
    visuals: input.exchange.visuals,
  });
  const addendum = visualAddendum(input.exchange, forms, input.candidates);
  return {
    forms,
    schema,
    addendumBytes: Buffer.byteLength(addendum, "utf8"),
    payload: payloadFor(
      input.exchange.runtime,
      digestMessages(input.exchange, input.article.title ?? "", input.article.text ?? "", addendum),
      "digest_visual_plan",
      schemaJson(schema),
      digestModelReplyLimit(input.exchange),
    ),
  };
}

export async function requestDigestVisual(input: {
  exchange: DigestModelExchange;
  article: z.infer<typeof ArticleSchema>;
  request: NonNullable<ReturnType<typeof buildDigestVisualRequest>>;
  signal: AbortSignal;
}): Promise<{ reply: DigestModelReply; proposal: unknown; forms: VisualType[] }> {
  const { request } = input;
  const reply = await sendCompletion(input.exchange, request.payload, input.signal, input.article, "label");
  const lengthStopped = reply.finish_reason === "length";
  if (reply.finish_reason !== "stop" && !lengthStopped) {
    throw new DigestModelExchangeError(
      "bad_shape",
      "Digest visual reply did not stop cleanly",
      reply,
    );
  }
  if (!input.exchange.runtime.thinkingEnabled && reply.reasoning_content !== null) {
    throw new DigestModelExchangeError(
      "bad_shape",
      "Digest model returned disabled reasoning",
      reply,
    );
  }
  let decoded: unknown;
  try {
    decoded = readDigestVisualCompletion(reply.content, lengthStopped);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new DigestModelExchangeError(
      lengthStopped ? "output_truncated" : "bad_shape",
      lengthStopped ? "Digest visual reply ended before completing a usable plan" : "Digest visual reply is not valid JSON",
      reply,
      error,
    );
  }
  let proposal: unknown;
  try {
    proposal = request.schema.parse(decoded);
  } catch (error) {
    if (!(error instanceof z.ZodError)) throw error;
    throw new DigestModelExchangeError(
      lengthStopped ? "output_truncated" : "bad_shape",
      "Digest visual reply has an invalid shape",
      reply,
      error,
    );
  }
  return {
    reply,
    proposal,
    forms: request.forms,
  };
}
