/** Cut the source when its summary request is over the prompt cap or leaves no reply room. */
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

type SourceEnd = { end: number; words: number };

function shorterParagraphEnds(source: string, wordCap: number): SourceEnd[] {
  const candidates: SourceEnd[] = [];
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

/** The cut of last resort, for a source whose first paragraph alone does not fit. */
function shorterWordEnds(source: string, wordCap: number): SourceEnd[] {
  // A word is what splitDigestSourceWords counts: a run without this whitespace.
  return [...source.matchAll(/[^\p{White_Space}\u001c-\u001f]+/gu)].slice(0, wordCap - 1)
    .map((word, index) => ({ end: word.index + word[0].length, words: index + 1 }));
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
  if (started >= input.shardDeadline) return item;
  const deadline = Math.min(input.shardDeadline, started + exchange.runtime.timeoutMs);
  const limit = AbortSignal.timeout(Math.ceil(deadline - started));
  const signal = AbortSignal.any([input.signal, limit]);
  const expired = new DOMException("Digest summary preparation timed out", "TimeoutError");
  function checkTime(): void {
    signal.throwIfAborted();
    if (performance.now() >= deadline) throw expired;
  }
  async function count(text: string, truncated: boolean) {
    checkTime();
    const request = await countDigestSummaryRequest({
      exchange, article: { title: item.fields.title, text, truncated }, signal,
    });
    checkTime();
    return request;
  }
  const failed = (error: DigestModelExchangeError): FittedDigestArticle => ({ ...item, summaryAdmission: { error } });
  const cap = exchange.summarize.max_prompt_tokens;
  const thinking = exchange.runtime.thinkingEnabled;
  let searching = false;
  try {
    const original = await count(item.fields.text, item.fields.truncated);
    const { tokens, window } = original.count;
    if (tokens <= cap && (thinking || tokens < window)) return { ...item, summaryAdmission: original };

    searching = true;
    // Binary search assumes a longer prefix never counts fewer tokens.
    async function longestFitting(ends: SourceEnd[]) {
      let longest: (SourceEnd & { request: Awaited<ReturnType<typeof count>> }) | undefined;
      for (let low = 0, high = ends.length - 1; low <= high;) {
        const middle = (low + high) >> 1;
        const candidate = ends[middle]!;
        const request = await count(item.sourceText.slice(0, candidate.end), true);
        const room = request.count.window - request.count.tokens;
        if (request.count.tokens <= cap && (thinking || room >= request.payload.max_tokens)) {
          longest = { ...candidate, request };
          low = middle + 1;
        } else high = middle - 1;
      }
      return longest;
    }
    const best = await longestFitting(shorterParagraphEnds(item.sourceText, item.fields.word_count))
      ?? await longestFitting(shorterWordEnds(item.sourceText, item.fields.word_count));
    if (best !== undefined) {
      return {
        ...item,
        fields: {
          ...item.fields,
          version: ARTICLE_VERSION,
          context_cropped: true,
          truncated: true,
          text: item.sourceText.slice(0, best.end),
          word_count: best.words,
          token_count: estimateDigestSourceTokens(best.words),
        },
        summaryAdmission: best.request,
      };
    }
    checkTime();
    return failed(refuseDigestSummaryWithoutRoom(
      original.count, `no source prefix fits max_prompt_tokens=${cap} and the configured reply limit`,
    ));
  } catch (error) {
    input.signal.throwIfAborted();
    if (error === expired || (limit.aborted && error === limit.reason)
      || (searching && error instanceof DigestModelExchangeError && error.code === "model_timed_out")) {
      return failed(new DigestModelExchangeError("model_timed_out",
        searching ? "Digest source crop search timed out" : "Digest summary prompt count timed out",
        undefined, error));
    }
    if (error instanceof DigestModelExchangeError) return failed(error);
    throw error;
  }
}
