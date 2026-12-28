/** Read the local text-analysis service's mention and sentence evidence. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { OwnedResponseBodyError, readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { z } from "zod";
import { classifyDigestConnectionFailure } from "./classify-digest-connection-failure";

const SPACY_ANALYZE_PATH = "/api/2026-11-08/run-ner-spacy";
const SPACY_FEATURES = ["entities", "sentences"] as const;
const SpacyAnalyzeRequestSchema = z.strictObject({
  text: z.string().min(1),
  language: z.enum(["en", "zh"]),
  features: z.array(z.enum([...SPACY_FEATURES, "linguistic_tokens"])).min(1),
});

const DigestTextAnalysisSettingsSchema = z.object({
  text_analysis: z.object({
    base_url: z.string().url(),
    language: z.enum(["en", "zh"]),
    request_timeout_seconds: z.number().positive().finite(),
    max_response_bytes: z.int().positive(),
  }),
});

const SpanSchema = z.object({
  text: z.string().min(1),
  start_char: z.number().int(),
  end_char: z.number().int(),
  label: z.string().min(1).optional(),
}).passthrough();

export const ReplySchema = z.object({
  features: z.array(z.record(z.string(), z.unknown())),
}).passthrough();

export type DigestTextAnalysisSettings = z.infer<
  typeof DigestTextAnalysisSettingsSchema
>["text_analysis"];

export type DigestMention = {
  label: string;
  start_char: number;
  end_char: number;
};

export type DigestSentence = {
  text: string;
  start_char: number;
  end_char: number;
};

export type DigestTextAnalysisOutcome =
  | "ok"
  | "unreachable"
  | "timed_out"
  | "refused"
  | "malformed";

export type DigestTextAnalysisResult = {
  mentions: DigestMention[];
  sentences: DigestSentence[];
  outcome: DigestTextAnalysisOutcome;
  elapsed_ms: number;
  http_status: number | null;
  dropped_mentions: number;
  dropped_sentences: number;
};

function parseLoopbackBaseUrl(value: string): URL {
  const address = new URL(value);
  if (
    address.protocol !== "http:"
    || address.hostname !== "127.0.0.1"
    || address.username !== ""
    || address.password !== ""
    || address.pathname !== "/"
    || address.search !== ""
    || address.hash !== ""
  ) throw new Error("Digest text-analysis destination must be a committed loopback address");
  return address;
}

export async function readDigestTextAnalysisSettings(
  root: string,
): Promise<DigestTextAnalysisSettings> {
  const raw = JSON.parse(await readFile(join(root, "config", "idhazh.json"), "utf8")) as unknown;
  const parsed = DigestTextAnalysisSettingsSchema.safeParse(raw);
  if (!parsed.success) throw new Error("Committed digest text-analysis settings are invalid");
  parseLoopbackBaseUrl(parsed.data.text_analysis.base_url);
  return parsed.data.text_analysis;
}

export function createDigestTextAnalysisRequest(
  settings: DigestTextAnalysisSettings,
  text: string,
  signal: AbortSignal,
  operation?: OperationMetadata,
  features: z.infer<typeof SpacyAnalyzeRequestSchema>["features"] = [...SPACY_FEATURES],
) {
  const body = SpacyAnalyzeRequestSchema.parse({
    text,
    language: settings.language,
    features,
  });
  const origin = parseLoopbackBaseUrl(settings.base_url);
  return {
    url: new URL(SPACY_ANALYZE_PATH, origin),
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Encoding": "identity",
        ...(operation === undefined ? {} : writeTraceContext(operation)),
      },
      body: JSON.stringify(body),
      redirect: "error" as const,
      proxy: "",
      timeout: false as const,
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(Math.ceil(settings.request_timeout_seconds * 1000)),
      ]),
    },
  };
}

export type DigestTextAnalysisTransport = (
  url: URL,
  init: ReturnType<typeof createDigestTextAnalysisRequest>["init"],
) => Promise<Response>;

export function readFeatureRows(
  features: Record<string, unknown>[],
  featureName: "entities" | "sentences" | "linguistic_tokens",
  fieldName: "mentions" | "sentences" | "tokens",
): { rows: unknown[]; valid: boolean } {
  const matching = features.filter(feature => feature.feature === featureName);
  if (matching.length !== 1) return { rows: [], valid: false };
  const [feature] = matching;
  const parsed = z.object({
    status: z.string(),
    data: z.record(z.string(), z.unknown()).nullable(),
  }).safeParse(feature);
  if (!parsed.success || parsed.data.status !== "complete" || parsed.data.data === null) {
    return { rows: [], valid: false };
  }
  const rows = parsed.data.data[fieldName];
  if (!Array.isArray(rows)) return { rows: [], valid: false };
  return { rows, valid: true };
}

function sourceSlice(codepoints: string[], start: number, end: number): string {
  return codepoints.slice(start, end).join("");
}

export function cutsSource(codepoints: string[], span: { text: string; start_char: number; end_char: number }): boolean {
  return span.start_char >= 0 && span.start_char < span.end_char && span.end_char <= codepoints.length
    && sourceSlice(codepoints, span.start_char, span.end_char) === span.text;
}

export function readDigestTextAnalysisResponse(
  text: string,
  value: unknown,
  elapsedMs: number,
  httpStatus: number,
): DigestTextAnalysisResult {
  const parsed = ReplySchema.safeParse(value);
  if (!parsed.success) {
    return {
      mentions: [],
      sentences: [],
      outcome: "malformed",
      elapsed_ms: elapsedMs,
      http_status: httpStatus,
      dropped_mentions: 0,
      dropped_sentences: 0,
    };
  }

  const codepoints = Array.from(text);
  const mentions: DigestMention[] = [];
  const sentences: DigestSentence[] = [];
  const mentionRows = readFeatureRows(parsed.data.features, "entities", "mentions");
  const sentenceRows = readFeatureRows(parsed.data.features, "sentences", "sentences");
  let droppedMentions = 0;
  let droppedSentences = 0;
  let malformed = !mentionRows.valid || !sentenceRows.valid;

  for (const [rows, kind] of [
    [mentionRows.rows, "mention"],
    [sentenceRows.rows, "sentence"],
  ] as const) {
    for (const row of rows) {
      const span = SpanSchema.safeParse(row);
      if (!span.success || (kind === "mention" && span.data.label === undefined)) {
        malformed = true;
        if (kind === "mention") droppedMentions += 1;
        else droppedSentences += 1;
        continue;
      }
      const { start_char: start, end_char: end, text: spanText } = span.data;
      if (
        start < 0
        || start >= end
        || end > codepoints.length
        || sourceSlice(codepoints, start, end) !== spanText
      ) {
        if (kind === "mention") droppedMentions += 1;
        else droppedSentences += 1;
        continue;
      }
      if (kind === "mention") {
        mentions.push({ label: span.data.label!, start_char: start, end_char: end });
      } else {
        sentences.push({
          text: sourceSlice(codepoints, start, end),
          start_char: start,
          end_char: end,
        });
      }
    }
  }

  return {
    mentions,
    sentences,
    outcome: malformed ? "malformed" : "ok",
    elapsed_ms: elapsedMs,
    http_status: httpStatus,
    dropped_mentions: droppedMentions,
    dropped_sentences: droppedSentences,
  };
}

export async function analyzeDigestArticle(input: {
  settings: DigestTextAnalysisSettings;
  text: string;
  signal: AbortSignal;
  transport?: DigestTextAnalysisTransport;
  operation?: OperationMetadata;
  onResponse?: (response: Response) => void;
  onHttpDuration?: (elapsedMs: number) => void;
  now?: () => number;
}): Promise<DigestTextAnalysisResult> {
  const started = performance.now();
  const request = createDigestTextAnalysisRequest(
    input.settings,
    input.text,
    input.signal,
    input.operation,
  );
  let response: Response;
  const now = input.now ?? (() => performance.now());
  const fetchStarted = now();
  try {
    response = await (input.transport ?? fetch)(request.url, request.init);
  } catch (error) {
    input.signal.throwIfAborted();
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    if (!timedOut && !(error instanceof TypeError)
      && classifyDigestConnectionFailure(error) === undefined) throw error;
    return {
      mentions: [],
      sentences: [],
      outcome: timedOut ? "timed_out" : "unreachable",
      elapsed_ms: Math.trunc(performance.now() - started),
      http_status: null,
      dropped_mentions: 0,
      dropped_sentences: 0,
    };
  }
  const fetchMs = Math.max(0, now() - fetchStarted);
  input.onResponse?.(response);

  const elapsedMs = Math.trunc(performance.now() - started);
  if (response.status !== 200) {
    input.onHttpDuration?.(fetchMs);
    return {
      mentions: [],
      sentences: [],
      outcome: "refused",
      elapsed_ms: elapsedMs,
      http_status: response.status,
      dropped_mentions: 0,
      dropped_sentences: 0,
    };
  }
  let value: unknown;
  try {
    const bodyStarted = now();
    value = await readOwnedResponse(response, input.settings.max_response_bytes, () => {
      input.onHttpDuration?.(fetchMs + Math.max(0, now() - bodyStarted));
    });
  } catch (error) {
    input.signal.throwIfAborted();
    if (!(error instanceof SyntaxError || error instanceof TypeError || error instanceof OwnedResponseBodyError)) {
      throw error;
    }
    return {
      mentions: [],
      sentences: [],
      outcome: "malformed",
      elapsed_ms: Math.trunc(performance.now() - started),
      http_status: response.status,
      dropped_mentions: 0,
      dropped_sentences: 0,
    };
  }
  return readDigestTextAnalysisResponse(
    input.text,
    value,
    Math.trunc(performance.now() - started),
    response.status,
  );
}
