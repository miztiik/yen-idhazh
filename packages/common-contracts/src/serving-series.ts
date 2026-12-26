/** Which llama-serving counters does a task-performance row store, and under which older column names? */
export const SERVING_SERIES = {
  promptTokens: "llamacpp:prompt_tokens_total",
  promptSeconds: "llamacpp:prompt_seconds_total",
  generationTokens: "llamacpp:tokens_predicted_total",
  generationSeconds: "llamacpp:tokens_predicted_seconds_total",
  contextPeak: "llamacpp:n_tokens_max",
} as const;

export const LEGACY_SERVING_COLUMNS = {
  server_prompt_tokens: SERVING_SERIES.promptTokens,
  server_prompt_seconds: SERVING_SERIES.promptSeconds,
  server_generation_tokens: SERVING_SERIES.generationTokens,
  server_generation_seconds: SERVING_SERIES.generationSeconds,
  server_context_peak_tokens: SERVING_SERIES.contextPeak,
} as const;
