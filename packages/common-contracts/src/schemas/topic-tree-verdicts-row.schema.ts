/** What did the judge answer to one topic-tree question, read twice? */
import { z } from "zod";
import { NonEmptySchema, RunIdSchema, SchemaVersionSchema, Sha256Schema, SlugSchema, reject } from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const TOPIC_TREE_VERDICTS_ROW_VERSION = "2026-12-27" as const;

export const TopicTreeVerdictsRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(TOPIC_TREE_VERDICTS_ROW_VERSION),
  date: AccountingDaySchema.describe("UTC day of the council night that judged it."),
  run_id: RunIdSchema.describe("The council run that judged it."),
  case_id: SlugSchema.describe("The question answered."),
  judge_model: SlugSchema,
  prompt_digest: Sha256Schema.describe("Digest of the task's prompt, answer schema and request settings."),
  answer: NonEmptySchema.nullable().describe("YES, NO or UNCLEAR, a chosen story key, or a grouping; null when unreadable."),
  answer_swapped: NonEmptySchema.nullable().describe("The answer with the sides swapped or the items reshuffled."),
  readings_agree: z.boolean(),
  decode_seconds: z.number().finite().nonnegative().nullable(),
}).superRefine((row, ctx) => {
  const agree = row.answer !== null && row.answer === row.answer_swapped;
  if (row.readings_agree !== agree) reject(ctx, "readings_agree says whether the two answers are the same", ["readings_agree"]);
}).meta({
  version: TOPIC_TREE_VERDICTS_ROW_VERSION,
  changelog: [{
    version: TOPIC_TREE_VERDICTS_ROW_VERSION,
    change: "Initial shape: one question's two readings.",
    why: "A consumer counts a verdict only when both readings agree and the night passed its planted cases.",
  }],
});
export type TopicTreeVerdictsRow = z.infer<typeof TopicTreeVerdictsRowSchema>;
export const TopicTreeVerdictsRowContract = {
  schemaVersion: TOPIC_TREE_VERDICTS_ROW_VERSION, schema: TopicTreeVerdictsRowSchema,
} as const;
