/** Sum only counters the Digest completion actually returned. */
export type DigestModelCall = "summary" | "label";

export type DigestModelReadings = {
  inputTokens: number | null;
  outputTokens: number | null;
  cachedTokens: number | null;
  prefillMs: number | null;
  decodeMs: number | null;
  finishReason: string | null;
  replyChars: number;
  slotId: number | null;
  kvTokensAtStart: number | null;
  prefixShared: boolean | null;
};

export type DigestModelCallObservation = {
  call: DigestModelCall;
  elapsedMs: number;
  readings: DigestModelReadings | null;
  budgetTokens: number;
};

export type DigestItemCalls = Partial<Record<DigestModelCall, DigestModelCallObservation>>;

export type DigestCaptureFacts = {
  prompt_sha256: string;
  prompt_chars: number;
  captured: boolean;
};

export function digestCallServerMs(readings: DigestModelReadings | null): number | null {
  return readings === null || readings.prefillMs === null || readings.decodeMs === null
    ? null : readings.prefillMs + readings.decodeMs;
}

export function measureDigestModelCalls() {
  let calls = 0;
  let tokensIn: number | null = 0;
  let tokensOut: number | null = 0;
  let modelMs: number | null = 0;
  return {
    observe({ readings }: DigestModelCallObservation) {
      if (readings === null) return;
      calls += 1;
      tokensIn = tokensIn === null || readings.inputTokens === null ? null : tokensIn + readings.inputTokens;
      tokensOut = tokensOut === null || readings.outputTokens === null ? null : tokensOut + readings.outputTokens;
      const served = digestCallServerMs(readings);
      modelMs = modelMs === null || served === null ? null : modelMs + served;
    },
    totals() {
      if (calls === 0) return {};
      return { model_calls: calls, tokens_in: tokensIn, tokens_out: tokensOut,
        model_seconds: modelMs === null ? null : modelMs / 1000 };
    },
  };
}
