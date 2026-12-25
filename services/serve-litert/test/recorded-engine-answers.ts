import type { FailedAnswer, GeneratedAnswer } from "../src/declare-engine-messages";

// Answers recorded from the engine process running library 0.21.0 and Gemma 4 E2B on an ubuntu-latest runner.

// "Count to fifty." with max_tokens 16: the library says "stop" although the reply was cut.
export const CUT_ANSWER: GeneratedAnswer = {
  type: "generated", content: "1, 2, 3, 4, 5, 6", finish_reason: "stop", prefill_tokens: 13, cached_tokens: 0,
  completion_tokens: 16, decode_tokens_per_second: 18.417095191608844, elapsed_ms: 2503.463183,
};

export const OVER_CONTEXT_ANSWER: FailedAnswer = {
  type: "failed", status: 8,
  message: "RESOURCE_EXHAUSTED: Input token ids are too long. Exceeding the maximum number of tokens allowed: "
    + "9009 >= 8192 [type.googleapis.com/odml.litert_lm.ContextLimitReached='']",
};

export const BAD_SCHEMA_ANSWER: FailedAnswer = {
  type: "failed", status: 13, message: "INTERNAL: Failed to create LLGuidance constraint: Invalid type: nonsense",
};
