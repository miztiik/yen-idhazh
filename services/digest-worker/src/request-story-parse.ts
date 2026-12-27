/** Which names and grammatical parse does the text-analysis service give one article's plain text? */
import type { OperationMetadata } from "@idhazh/common-contracts";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { z } from "zod";
import {
  createDigestTextAnalysisRequest, cutsSource, readDigestTextAnalysisResponse, readFeatureRows, ReplySchema,
} from "./analyze-digest-article";
import type { DigestMention, DigestTextAnalysisSettings, DigestTextAnalysisTransport } from "./analyze-digest-article";

const TokenRowSchema = z.object({
  text: z.string().min(1),
  start_char: z.number().int(),
  end_char: z.number().int(),
  sentence_index: z.number().int().nonnegative(),
  lemma: z.string().nullable(),
  part_of_speech: z.string().nullable(),
  dependency: z.string().nullable(),
  head_index: z.number().int().nullable(),
  morphology: z.string().nullable(),
});

/** One token's annotations; `head_index` is the position of its head in the same list. */
export type StoryToken = Omit<z.infer<typeof TokenRowSchema>, "text">;

export type StoryParse =
  | { outcome: "ok"; tokens: StoryToken[]; mentions: DigestMention[] }
  | { outcome: "timed_out" | "unreachable" | "refused" | "malformed" };

/** Undefined unless every token cuts the source: heads name tokens by position, so one bad token breaks them all. */
export function readStoryParse(text: string, value: unknown): StoryToken[] | undefined {
  const reply = ReplySchema.safeParse(value);
  if (!reply.success) return undefined;
  const { rows, valid } = readFeatureRows(reply.data.features, "linguistic_tokens", "tokens");
  if (!valid) return undefined;
  const codepoints = Array.from(text);
  const tokens: StoryToken[] = [];
  for (const row of rows) {
    const token = TokenRowSchema.safeParse(row);
    if (!token.success || !cutsSource(codepoints, token.data)) return undefined;
    const { text: _text, ...annotations } = token.data;
    if (annotations.head_index !== null && (annotations.head_index < 0 || annotations.head_index >= rows.length)) {
      return undefined;
    }
    tokens.push(annotations);
  }
  return tokens;
}

/** Bounded by its own timeout; every failure but the caller's own cancellation is an outcome. */
export async function requestStoryParse(input: {
  settings: DigestTextAnalysisSettings;
  timeoutSeconds: number;
  text: string;
  signal: AbortSignal;
  transport?: DigestTextAnalysisTransport;
  operation?: OperationMetadata;
}): Promise<StoryParse> {
  let limit: AbortSignal | undefined;
  let answered = false;
  try {
    const request = createDigestTextAnalysisRequest(
      { ...input.settings, request_timeout_seconds: input.timeoutSeconds },
      input.text, input.signal, input.operation, ["entities", "sentences", "linguistic_tokens"],
    );
    limit = request.init.signal;
    const response = await (input.transport ?? fetch)(request.url, request.init);
    answered = true;
    if (response.status !== 200) return { outcome: "refused" };
    const value = await readOwnedResponse(response, input.settings.max_response_bytes);
    const names = readDigestTextAnalysisResponse(input.text, value, 0, response.status);
    const tokens = readStoryParse(input.text, value);
    return tokens === undefined || names.outcome !== "ok"
      ? { outcome: "malformed" } : { outcome: "ok", tokens, mentions: names.mentions };
  } catch (error) {
    input.signal.throwIfAborted();
    if (limit?.aborted || (error instanceof Error && error.name === "TimeoutError")) return { outcome: "timed_out" };
    return { outcome: answered ? "malformed" : "unreachable" };
  }
}
