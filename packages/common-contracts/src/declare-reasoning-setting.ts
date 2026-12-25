/** What does a stage's `reasoning` setting say about the model's hidden thinking before its answer? */
import { z } from "zod";

const ReasoningOffSchema = z.strictObject({ mode: z.literal("off") });
const ReasoningOnSchema = z.strictObject({
  mode: z.literal("on"),
  budget_tokens: z.int().positive().optional(),
});

/**
 * `off` turns thinking off, `on` turns it on, and `on` with `budget_tokens` caps it at that many tokens: llama-server's
 * own `reasoning_budget_tokens`. A missing `budget_tokens` means no cap, and `null` is not a second spelling of that.
 * `idhazh.contracts.knobs.reasoning.ReasoningSetting` is the Python copy; both languages run the same cases in
 * `test/declare-reasoning-setting.test.ts` and `backend/tests/contracts/test_reasoning_setting.py`.
 */
export const ReasoningSettingSchema = z.discriminatedUnion("mode", [ReasoningOffSchema, ReasoningOnSchema]);
export type ReasoningSetting = z.infer<typeof ReasoningSettingSchema>;
