/** Admit whole texts in order and reconcile actual forward work. */
import { ENCODER_VERSION, EncodeTextsResultSchema } from "./declare-encoder-contracts";
import type { EncoderIdentity, EncoderSettings, EncoderWork, TextResult } from "./declare-encoder-contracts";
import type { EncoderModel } from "./load-encoder-model";

export function emptyWork(): EncoderWork {
  return { tokens_in: 0, successful_texts: 0, forwards: 0, model_seconds: 0, elapsed_ms: 0, skips: 0 };
}

export class EncodingFailure extends Error {
  constructor(readonly work: EncoderWork, cause: unknown) {
    super("Encoder could not complete its admitted work", { cause });
  }
}

export async function encodeTexts(input: {
  texts: readonly string[]; settings: EncoderSettings; encoder: EncoderIdentity; model: EncoderModel; started: number;
}) {
  const { texts, settings, encoder, model, started } = input;
  const results: TextResult[] = [];
  const work = emptyWork();
  try {
    for (const text of texts) {
      let result: TextResult;
      if (/^[\p{White_Space}\u001c-\u001f]*$/u.test(text)) {
        result = { status: "skipped", code: "EMPTY_TEXT", tokens_in: 0 };
      } else if (text.length > settings.max_text_chars && [...text].length > settings.max_text_chars) {
        result = { status: "skipped", code: "TEXT_TOO_LARGE", tokens_in: 0 };
      } else {
        const { tokens, forward } = model.tokenize(text);
        if (tokens > encoder.max_tokens) {
          result = { status: "skipped", code: "TOKEN_LIMIT", tokens_in: tokens };
        } else if (work.tokens_in + tokens > settings.max_work_tokens) {
          result = { status: "skipped", code: "WORK_LIMIT", tokens_in: tokens };
        } else {
          const began = performance.now();
          work.forwards++;
          let vector: number[];
          try { vector = await forward(); }
          finally { work.model_seconds += (performance.now() - began) / 1000; }
          result = { status: "encoded", tokens_in: tokens, vector };
          work.successful_texts++;
          work.tokens_in += tokens;
        }
      }
      if (result.status === "skipped") work.skips++;
      results.push(result);
    }
    work.elapsed_ms = performance.now() - started;
    return EncodeTextsResultSchema.parse({ version: ENCODER_VERSION, encoder, results, work });
  } catch (error) {
    work.elapsed_ms = performance.now() - started;
    throw new EncodingFailure(work, error);
  }
}
