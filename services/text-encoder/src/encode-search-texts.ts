/** Admit whole texts in order, encode each on its own forward pass and reconcile the work done. */
import { SEARCH_VERSION, SearchTextsResultSchema } from "./declare-search-contracts";
import type { SearchSettings, SearchTextResult } from "./declare-search-contracts";
import type { EncoderWork } from "./declare-encoder-contracts";
import type { SearchModel } from "./load-search-model";

export class SearchEncodingFailure extends Error {
  constructor(readonly work: EncoderWork, cause: unknown) {
    super("The search encoder could not complete its admitted work", { cause });
  }
}

export async function encodeSearchTexts(input: {
  texts: readonly string[]; maxTokens: number; settings: Pick<SearchSettings, "max_text_chars">; model: SearchModel;
}) {
  const { texts, maxTokens, settings, model } = input;
  const started = performance.now();
  const results: SearchTextResult[] = [];
  const work: EncoderWork = { tokens_in: 0, successful_texts: 0, forwards: 0, model_seconds: 0, elapsed_ms: 0, skips: 0 };
  try {
    for (const text of texts) {
      let result: SearchTextResult;
      if (/^[\p{White_Space}\u001c-\u001f]*$/u.test(text)) {
        result = { status: "skipped", code: "EMPTY_TEXT", tokens_in: 0 };
      } else if (text.length > settings.max_text_chars && [...text].length > settings.max_text_chars) {
        result = { status: "skipped", code: "TEXT_TOO_LARGE", tokens_in: 0 };
      } else {
        // A longer text is truncated at the cap, never refused: the sentence is read as far as the cap allows.
        const { ids, forward } = model.tokenize(text, maxTokens);
        const began = performance.now();
        work.forwards++;
        let vector: number[];
        try { vector = await forward(); }
        finally { work.model_seconds += (performance.now() - began) / 1000; }
        result = { status: "encoded", tokens_in: ids.length, vector };
        work.successful_texts++;
        work.tokens_in += ids.length;
      }
      if (result.status === "skipped") work.skips++;
      results.push(result);
    }
    work.elapsed_ms = performance.now() - started;
    return SearchTextsResultSchema.parse({ version: SEARCH_VERSION, encoder: model.identity, results, work });
  } catch (error) {
    work.elapsed_ms = performance.now() - started;
    throw new SearchEncodingFailure(work, error);
  }
}
