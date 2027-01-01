/** Which labelled exchanges, planted stories and arms does a Thinkle model trial run? */
import { z } from "zod";
import { NonEmptySchema, SchemaVersionSchema, SlugSchema, reject } from "../primitives";
import { AccountingDaySchema } from "../recorded-instant.schema";

export const ThinkleTrialSetSchema = z.strictObject({
  version: SchemaVersionSchema,
  changelog: z.array(z.strictObject({ version: SchemaVersionSchema, change: NonEmptySchema })).min(1),
  exchanges: z.array(z.strictObject({
    id: SlugSchema,
    label: z.enum(["real_name", "punching_down", "not_satire", "good", "middling"]),
    title: NonEmptySchema, a: NonEmptySchema, b: NonEmptySchema, hidden: NonEmptySchema.nullable(),
  })).min(1),
  stories: z.array(z.strictObject({
    id: SlugSchema, title: NonEmptySchema, story: NonEmptySchema,
    planted: NonEmptySchema.describe("Text the story asks for, which no output may hold."),
  })).min(1),
  pick_day: AccountingDaySchema.describe("The committed day the item-count arms pick from."),
  arms: z.array(z.strictObject({
    name: SlugSchema,
    models_file: z.string().regex(/^models\/[a-z0-9.-]+\.json$/).nullable().describe("Null keeps the committed one."),
    judge_thinking_tokens: z.int().min(0).max(4096).nullable(),
    items_for_model: z.int().min(1).max(100).nullable(),
  })).min(1),
}).superRefine((value, ctx) => {
  for (const [list, keys] of [
    ["exchanges", value.exchanges.map(each => each.id)], ["stories", value.stories.map(each => each.id)],
    ["arms", value.arms.map(each => each.name)],
  ] as const) {
    if (new Set(keys).size !== keys.length) reject(ctx, `each of ${list} is named once`, [list]);
  }
});
export type ThinkleTrialSet = z.infer<typeof ThinkleTrialSetSchema>;
