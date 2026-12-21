/** Fit a whole source prefix only when the exact summary request leaves no reply room. */
import { ARTICLE_VERSION } from "@idhazh/common-contracts/schemas/article";
import {
  countDigestSummaryRequest,
  DigestModelExchangeError,
  refuseDigestSummaryWithoutRoom,
} from "./digest-model-exchange";
import type { DigestModelExchange, DigestSummaryAdmission } from "./digest-model-exchange";
import { estimateDigestSourceTokens, splitDigestSourceWords } from "./prepare-digest-shard-articles";
import type { PreparedDigestArticle } from "./prepare-digest-shard-articles";

export type FittedDigestArticle = PreparedDigestArticle & {
  fields: { version?: typeof ARTICLE_VERSION; context_cropped?: true };
  summaryAdmission?: DigestSummaryAdmission;
};

function shorterParagraphEnds(source: string, wordCap: number): { end: number; words: number }[] {
  const candidates: { end: number; words: number }[] = [];
  let start = 0;
  let words = 0;
  // The sanitizer uses blank lines for paragraph breaks; a single newline is not a cut.
  for (const boundary of source.matchAll(/\n\n+/gu)) {
    const end = boundary.index;
    const paragraphWords = splitDigestSourceWords(source.slice(start, end)).length;
    words += paragraphWords;
    if (words >= wordCap) break;
    if (paragraphWords > 0) candidates.push({ end, words });
    start = end + boundary[0].length;
  }
  return candidates;
}

export async function fitDigestSummaryArticle(input: {
  item: PreparedDigestArticle;
  exchange: DigestModelExchange;
  shardDeadline: number;
  signal: AbortSignal;
}): Promise<FittedDigestArticle> {
  const { item, exchange } = input;
  input.signal.throwIfAborted();
  const started = performance.now();
  if (exchange.runtime.thinkingEnabled || started >= input.shardDeadline) return item;
  const deadline = Math.min(input.shardDeadline, started + exchange.runtime.timeoutMs);
  const limit = AbortSignal.timeout(Math.ceil(deadline - started));
  const signal = AbortSignal.any([input.signal, limit]);
  const expired = new DOMException("Digest summary preparation timed out", "TimeoutError");
  function checkTime(): void {
    signal.throwIfAborted();
    if (performance.now() >= deadline) throw expired;
  }
  async function count(text: string) {
    checkTime();
    const request = await countDigestSummaryRequest({ exchange, article: { title: item.fields.title, text }, signal });
    checkTime();
    return request;
  }
  const failed = (error: DigestModelExchangeError): FittedDigestArticle => ({ ...item, summaryAdmission: { error } });
  let searching = false;
  try {
    const original = await count(item.fields.text);
    if (original.count.tokens < original.count.window) return { ...item, summaryAdmission: original };

    searching = true;
    const candidates = shorterParagraphEnds(item.sourceText, item.fields.word_count);
    // Test longest first so token counts need not be monotonic at a cut.
    for (const { end, words } of candidates.reverse()) {
      const text = item.sourceText.slice(0, end);
      const candidate = await count(text);
      if (candidate.count.window - candidate.count.tokens < candidate.payload.max_tokens) continue;
      return {
        ...item,
        fields: {
          ...item.fields,
          version: ARTICLE_VERSION,
          context_cropped: true,
          truncated: true,
          text,
          word_count: words,
          token_count: estimateDigestSourceTokens(words),
        },
        summaryAdmission: candidate,
      };
    }
    checkTime();
    return failed(refuseDigestSummaryWithoutRoom(original.count, "no whole paragraph prefix leaves room for the configured reply limit"));
  } catch (error) {
    input.signal.throwIfAborted();
    if (error === expired || (limit.aborted && error === limit.reason)
      || (searching && error instanceof DigestModelExchangeError && error.code === "model_timed_out")) {
      return failed(new DigestModelExchangeError("model_timed_out",
        searching ? "Digest whole-paragraph crop search timed out" : "Digest summary prompt count timed out",
        undefined, error));
    }
    if (error instanceof DigestModelExchangeError) return failed(error);
    throw error;
  }
}
