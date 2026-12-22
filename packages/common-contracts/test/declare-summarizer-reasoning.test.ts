/** Does the digest's `summarizer_reasoning` schema accept and refuse exactly what its Python twin does? */
import { describe, expect, test } from "bun:test";
import { SUMMARIZER_BUDGET_REFUSAL, SummarizerReasoningSchema } from "../src/declare-summarizer-reasoning";
import type { SummarizerReasoning } from "../src/declare-summarizer-reasoning";

// `backend/tests/contracts/test_summarizer_reasoning.py` runs these cases under the same names against `AppConfig`.
const accepts = (value: unknown) => SummarizerReasoningSchema.safeParse(value).success;

// Spelled out here as well as in the source, so one edit to either copy of the sentence fails a test.
const BUDGET_REFUSAL = "summarizer_reasoning takes no budget_tokens: the digest does not cap thinking separately, "
  + "and sampling.max_tokens in the model file bounds the whole reply. Leave budget_tokens out.";

describe("summarizer reasoning", () => {
  test("accepts off and on", () => {
    expect(SummarizerReasoningSchema.parse({ mode: "off" })).toEqual({ mode: "off" });
    expect(SummarizerReasoningSchema.parse({ mode: "on" })).toEqual({ mode: "on" });
  });

  test("round trips through its own dump", () => {
    const settings: SummarizerReasoning[] = [{ mode: "off" }, { mode: "on" }];
    for (const value of settings) {
      expect(SummarizerReasoningSchema.parse(JSON.parse(JSON.stringify(SummarizerReasoningSchema.parse(value))))).toEqual(value);
    }
  });

  test("refuses a budget by name, in the words the Python contract uses", () => {
    expect(SUMMARIZER_BUDGET_REFUSAL).toBe(BUDGET_REFUSAL);
    const refused = SummarizerReasoningSchema.safeParse({ mode: "on", budget_tokens: 128 });
    expect(refused.success).toBe(false);
    expect(refused.error?.issues.map(issue => issue.message)).toEqual([BUDGET_REFUSAL]);
  });

  test("refuses what the shared vocabulary refuses", () => {
    const refused = [
      { mode: "on", budget_tokens: 0 }, { mode: "on", budget_tokens: null }, { mode: "off", budget_tokens: 128 },
      { mode: "auto" }, { budget_tokens: 128 }, { mode: "off", extra: 1 }, { mode: "on", extra: 1 }, "off", null,
    ];
    for (const value of refused) expect(accepts(value), JSON.stringify(value)).toBe(false);
  });
});
