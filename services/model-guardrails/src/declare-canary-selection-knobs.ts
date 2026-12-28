/** Which knobs choose how many planted-article canaries a run picks, and what does a bad value mean? */
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { z } from "zod";

export const DEFAULT_CANARY_LIMIT = 2;
export const DEFAULT_CANARY_CATCH_UP_LIMIT = 6;
export const MAX_CANARY_LIMIT = 10;
export const DEFAULT_CANARY_LOOKBACK_DAYS = 7;
export const MAX_CANARY_LOOKBACK_DAYS = 31;

function warnInvalidKnob(knob: string, used: number | boolean): void {
  writeEventLine({ event: "model_guardrails_canary_knob_invalid", knob, used });
}

// A bad value never fails a run: it means the default and one warning. An absent key is the default, quietly.
function booleanKnob(name: string, fallback: boolean) {
  return z.boolean().catch(() => {
    warnInvalidKnob(name, fallback);
    return fallback;
  }).default(fallback);
}

function countKnob(name: string, max: number, fallback: number) {
  return z.int().min(1).max(max).catch(() => {
    warnInvalidKnob(name, fallback);
    return fallback;
  }).default(fallback);
}

export const CanarySelectionKnobs = {
  include_model_guardrails_canaries: booleanKnob("include_model_guardrails_canaries", true),
  model_guardrails_canary_limit: countKnob("model_guardrails_canary_limit", MAX_CANARY_LIMIT, DEFAULT_CANARY_LIMIT),
  model_guardrails_canary_catch_up_limit: countKnob(
    "model_guardrails_canary_catch_up_limit", MAX_CANARY_LIMIT, DEFAULT_CANARY_CATCH_UP_LIMIT,
  ),
  model_guardrails_canary_lookback_days: countKnob(
    "model_guardrails_canary_lookback_days", MAX_CANARY_LOOKBACK_DAYS, DEFAULT_CANARY_LOOKBACK_DAYS,
  ),
};
