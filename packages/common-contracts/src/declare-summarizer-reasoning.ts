/** What may the digest's optional `summarizer_reasoning` say about its model's hidden thinking? */
import { ReasoningSettingSchema } from "./declare-reasoning-setting";
import type { ReasoningSetting } from "./declare-reasoning-setting";

/**
 * What a `summarizer_reasoning` that carries a budget is refused with, in the same words in both languages:
 * `idhazh.contracts.knobs.summarizer_reasoning.BUDGET_REFUSAL` is the Python copy, and
 * `test/declare-summarizer-reasoning.test.ts` and `backend/tests/contracts/test_summarizer_reasoning.py` hold the two equal.
 */
export const SUMMARIZER_BUDGET_REFUSAL =
  "summarizer_reasoning takes no budget_tokens: the digest does not cap thinking separately, "
  + "and sampling.max_tokens in the model file bounds the whole reply. Leave budget_tokens out.";

/** `off` or `on`, and no cap: the digest's reply is bounded as a whole by the model file's `sampling.max_tokens`. */
export type SummarizerReasoning = { mode: "off" } | { mode: "on" };

const takesNoBudget = (setting: ReasoningSetting): setting is SummarizerReasoning =>
  setting.mode === "off" || setting.budget_tokens === undefined;

/**
 * The shared vocabulary minus a budget, so the three copies of the digest's app settings cannot each refuse it in their
 * own words. A budget is refused by name instead of being sent: a setting that says one thing while the requests do
 * another is the defect, and nothing downstream would show it. Absent is the one spelling of no setting, so a copy
 * declares the key `.optional()`, which refuses `null` as the Python contract does.
 */
export const SummarizerReasoningSchema = ReasoningSettingSchema.refine(takesNoBudget, SUMMARIZER_BUDGET_REFUSAL);
