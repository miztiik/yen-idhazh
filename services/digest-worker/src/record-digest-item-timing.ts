/** Project observed call, queue and stage clocks onto the existing health row. */
import type { DigestItemHealthMeasurements } from "./build-digest-item-health-row";
import { digestCallServerMs } from "./measure-digest-model-calls";
import type { DigestItemCalls, DigestModelCallObservation } from "./measure-digest-model-calls";

export function digestMeasurementToken(value: string): string | null {
  return value.toLowerCase().replace(/[^a-z0-9_.+-]+/gu, "-").replace(/^[_.+-]+|-+$/gu, "").slice(0, 64) || null;
}

function quotient(numerator: number | null, denominator: number | null, scale: number): number | null {
  return numerator === null || denominator === null || denominator <= 0 ? null
    : Math.round(numerator / denominator * scale * 100) / 100;
}

export function digestCallTiming({ readings, elapsedMs }: DigestModelCallObservation) {
  const finish = readings?.finishReason;
  const finishReason = finish === "stop" || finish === "length" || finish === "content_filter"
    || finish === "tool_calls" || finish === "function_call" ? finish : null;
  const evaluated = readings?.inputTokens == null || readings.cachedTokens === null
    ? null : readings.inputTokens - readings.cachedTokens;
  return {
    wallMs: elapsedMs, finishReason,
    cachePct: quotient(readings?.cachedTokens ?? null, readings?.inputTokens ?? null, 100),
    prefillRate: quotient(evaluated, readings?.prefillMs ?? null, 1000),
    decodeRate: quotient(readings?.outputTokens ?? null, readings?.decodeMs ?? null, 1000),
  };
}

export function digestItemMeasurements(input: {
  analyzeMs: number; itemMs: number; summarizeMs: number | null; faithfulnessMs: number | null;
  visualDecisionMs: number | null;
  calls: Readonly<DigestItemCalls>;
}): DigestItemHealthMeasurements {
  const { summary, label } = input.calls;
  const summaryTiming = summary === undefined ? null : digestCallTiming(summary);
  const labelTiming = label === undefined ? null : digestCallTiming(label);
  const summaryServed = digestCallServerMs(summary?.readings ?? null);
  const labelServed = label === undefined ? 0 : digestCallServerMs(label.readings);
  return {
    item_total_ms: input.itemMs, analyze_ms: input.analyzeMs, summarize_ms: input.summarizeMs,
    faithfulness_ms: input.faithfulnessMs,
    stage_gap_ms: input.itemMs - input.analyzeMs - (input.summarizeMs ?? 0) - (input.faithfulnessMs ?? 0),
    model_wait_ms: input.summarizeMs === null || summaryServed === null || labelServed === null
      ? null : Math.max(input.summarizeMs - summaryServed - labelServed, 0),
    summary_ms: summaryTiming?.wallMs ?? null, label_ms: labelTiming?.wallMs ?? null,
    summary_finish_reason: summaryTiming?.finishReason ?? null,
    label_finish_reason: labelTiming?.finishReason ?? null,
    summary_budget_tokens: summary?.budgetTokens ?? null,
    run_visual_decision: summary === undefined ? null : label !== undefined,
    visual_plan_ms: input.visualDecisionMs,
    visual_plan_ms_is_estimate: input.visualDecisionMs === null ? null : false,
    visual_plan_tokens_written: label?.readings?.outputTokens ?? null,
    summary_cache_pct: summaryTiming?.cachePct ?? null, label_cache_pct: labelTiming?.cachePct ?? null,
    summary_prefill_tokens_per_s: summaryTiming?.prefillRate ?? null,
    label_prefill_tokens_per_s: labelTiming?.prefillRate ?? null,
    summary_decode_tokens_per_s: summaryTiming?.decodeRate ?? null,
    label_decode_tokens_per_s: labelTiming?.decodeRate ?? null,
    slot_id: summary?.readings?.slotId ?? null, kv_tokens_at_start: summary?.readings?.kvTokensAtStart ?? null,
    prefix_shared_with_previous: summary?.readings?.prefixShared ?? null,
  };
}
