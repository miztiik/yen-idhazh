/** Turn one checked model reply into the saved summary payload. */
import { z } from "zod";
import {
  deriveSummaryOutputDigest,
  normalizeSummaryProse,
  SUMMARY_VERSION,
  SummarySchema,
} from "@idhazh/common-contracts/schemas/summary";
import { leakedAddress } from "@idhazh/common-contracts/source-text";
import type { Article } from "@idhazh/common-contracts/schemas/article";
import type { Summary } from "@idhazh/common-contracts/schemas/summary";
import { cleanDigestClassificationProse } from "./clean-digest-classification-prose";
import type { DigestModelExchange, DigestModelReply, DigestSummaryAdmission } from "./digest-model-exchange";
import {
  DigestModelExchangeError,
  requestDigestSummary,
} from "./digest-model-exchange";

type SummaryCallKind = "summarize" | "visual_plan";

function callCost(kind: SummaryCallKind, reply: DigestModelReply) {
  return {
    kind,
    prefill_ms: reply.prefill_ms,
    decode_ms: reply.decode_ms,
    input_tokens: reply.prompt_tokens,
    output_tokens: reply.completion_tokens,
    cached_tokens: Math.min(reply.cached_tokens, reply.prompt_tokens),
  };
}

function failedSummary(input: {
  article: Article;
  exchange: DigestModelExchange;
  attempt: number;
  generatedAt: string;
  summarizeMs: number;
  failureCode: "model_unreachable" | "model_refused" | "model_timed_out" | "context_exceeded" | "output_truncated" | "bad_shape"
    | "summary_too_short" | "leaked_address";
  detail: string;
  reply?: DigestModelReply;
}): Summary {
  const cost = input.reply === undefined ? null : callCost("summarize", input.reply);
  return SummarySchema.parse({
    version: SUMMARY_VERSION,
    item_id: input.article.item_id,
    url_key: input.article.url_key,
    title: null,
    summary: null,
    output_digest: deriveSummaryOutputDigest(null),
    model_id: input.exchange.runtime.modelId,
    attempt: input.attempt,
    source_truncated: input.article.truncated,
    ...(cost === null ? {} : {
      input_tokens: cost.input_tokens,
      output_tokens: cost.output_tokens,
      prefill_ms: cost.prefill_ms,
      decode_ms: cost.decode_ms,
      cached_tokens: cost.cached_tokens,
      call_2: cost,
    }),
    summarize_ms: input.summarizeMs,
    generated_at: input.generatedAt,
    status: "failed",
    failure_code: input.failureCode,
    failure_detail: input.detail.slice(0, 500),
  });
}

const DraftSchema = z.strictObject({
  notes_to_summaries: z.array(z.string()).optional(),
  title: z.string().min(1),
  summary: z.string().min(1),
  classification: z.strictObject({
    article_kind: z.string(),
    sentiment: z.string(),
    stances: z.record(z.string(), z.string()),
  }).optional(),
});

function publishedTitle(value: string): string | null {
  const title = value.split(/[\p{White_Space}\u001c-\u001f]+/u).filter(Boolean).join(" ");
  if (
    !title
    || Array.from(title).length > 500
    || !/[A-Za-z0-9\p{L}\p{N}]/u.test(title)
    || leakedAddress(title) !== null
  ) return null;
  return title;
}

function classificationFields(
  exchange: DigestModelExchange,
  classification: z.infer<typeof DraftSchema>["classification"],
): Pick<Summary, "article_kind" | "sentiment" | "stances" | "raw_stances" | "stance_gate_open"> {
  if (classification === undefined) {
    return {
      article_kind: null,
      sentiment: null,
      stances: null,
      raw_stances: null,
      stance_gate_open: null,
    };
  }
  const kind = exchange.taxonomy.article_kinds.find(
    entry => entry.id === classification.article_kind,
  );
  const gateOpen = kind?.opens_stance_gate ?? false;
  const stances = kind === undefined
    ? null
    : gateOpen
      ? classification.stances
      : Object.fromEntries(exchange.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id]));
  return {
    article_kind: kind?.id ?? null,
    sentiment: classification.sentiment,
    stances,
    raw_stances: kind === undefined ? null : classification.stances,
    stance_gate_open: gateOpen,
  };
}

export async function buildDigestSummary(input: {
  article: Article;
  exchange: DigestModelExchange;
  attempt: number;
  generatedAt: string;
  signal: AbortSignal;
  admission?: DigestSummaryAdmission;
}): Promise<{ summary: Summary; reply?: DigestModelReply }> {
  const started = performance.now();
  let result: Awaited<ReturnType<typeof requestDigestSummary>>;
  try {
    result = await requestDigestSummary({
      exchange: input.exchange,
      article: input.article,
      signal: input.signal,
      admission: input.admission,
    });
  } catch (error) {
    input.signal.throwIfAborted();
    if (!(error instanceof DigestModelExchangeError)) throw error;
    const summarizeMs = Math.trunc(performance.now() - started);
    return {
      summary: failedSummary({
        article: input.article,
        exchange: input.exchange,
        attempt: input.attempt,
        generatedAt: input.generatedAt,
        summarizeMs,
        failureCode: error.code,
        detail: error.message,
        ...(error.reply === undefined ? {} : { reply: error.reply }),
      }),
      ...(error.reply === undefined ? {} : { reply: error.reply }),
    };
  }

  const draft = DraftSchema.parse(result.draft);
  const summarizeMs = Math.trunc(performance.now() - started);
  const prose = cleanDigestClassificationProse(
    draft, input.exchange.taxonomy.stance_axes.map(axis => axis.id),
  );
  const summaryText = prose === null ? null : normalizeSummaryProse(prose);
  if (!summaryText || !/[A-Za-z0-9\p{L}\p{N}]/u.test(summaryText)) {
    return {
      summary: failedSummary({
        article: input.article,
        exchange: input.exchange,
        attempt: input.attempt,
        generatedAt: input.generatedAt,
        summarizeMs,
        failureCode: "bad_shape",
        detail: prose === null
          ? "The title or summary contains classification metadata."
          : "The summary has no publishable prose after normalization.",
        reply: result.reply,
      }),
      reply: result.reply,
    };
  }
  const leak = leakedAddress(summaryText);
  if (leak !== null) {
    return {
      summary: failedSummary({
        article: input.article,
        exchange: input.exchange,
        attempt: input.attempt,
        generatedAt: input.generatedAt,
        summarizeMs,
        failureCode: "leaked_address",
        detail: `The summary may not be published: ${leak}.`,
        reply: result.reply,
      }),
      reply: result.reply,
    };
  }
  const summaryChars = Array.from(summaryText).length;
  if (summaryChars < input.exchange.summarize.min_summary_chars) {
    return {
      summary: failedSummary({
        article: input.article,
        exchange: input.exchange,
        attempt: input.attempt,
        generatedAt: input.generatedAt,
        summarizeMs,
        failureCode: "summary_too_short",
        detail: `Summary has ${summaryChars} characters; requires at least ${input.exchange.summarize.min_summary_chars}.`,
        reply: result.reply,
      }),
      reply: result.reply,
    };
  }

  const title = publishedTitle(draft.title);
  const cost = callCost("summarize", result.reply);
  const summary = SummarySchema.parse({
    version: SUMMARY_VERSION,
    item_id: input.article.item_id,
    url_key: input.article.url_key,
    title,
    summary: summaryText,
    output_digest: deriveSummaryOutputDigest(summaryText, title),
    ...classificationFields(input.exchange, draft.classification),
    model_id: input.exchange.runtime.modelId,
    attempt: input.attempt,
    source_truncated: input.article.truncated,
    input_tokens: cost.input_tokens,
    output_tokens: cost.output_tokens,
    prefill_ms: cost.prefill_ms,
    decode_ms: cost.decode_ms,
    cached_tokens: cost.cached_tokens,
    summarize_ms: summarizeMs,
    call_2: cost,
    generated_at: input.generatedAt,
    status: "ok",
  });
  return { summary, reply: result.reply };
}

export function addDigestVisualCall(
  summary: Summary,
  reply: DigestModelReply | undefined,
  durationMs: number,
): Summary {
  if (reply === undefined) return SummarySchema.parse({ ...summary, duration_ms: durationMs });
  const visual = callCost("visual_plan", reply);
  const summaryCall = summary.call_2;
  return SummarySchema.parse({
    ...summary,
    call_1: visual,
    prefill_ms: visual.prefill_ms + (summaryCall?.prefill_ms ?? 0),
    decode_ms: visual.decode_ms + (summaryCall?.decode_ms ?? 0),
    input_tokens: visual.input_tokens + (summaryCall?.input_tokens ?? 0),
    output_tokens: visual.output_tokens + (summaryCall?.output_tokens ?? 0),
    cached_tokens: visual.cached_tokens + (summaryCall?.cached_tokens ?? 0),
    duration_ms: durationMs,
  });
}
