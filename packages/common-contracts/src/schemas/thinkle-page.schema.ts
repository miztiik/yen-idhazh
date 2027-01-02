/** What does one month's Thinkle page file hold? */
import { z } from "zod";
import { DigestItemIdSchema, MonthStampSchema, NonEmptySchema, RunIdSchema, reject } from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const THINKLE_PAGE_VERSION = "2026-12-31" as const;
/** Under the published folder, and so on the site; one file a month. */
export const THINKLE_PAGE_DIRECTORY = "lab/thinkle" as const;

const LineSchema = NonEmptySchema.max(200);

export const ThinklePageEntrySchema = z.strictObject({
  date: AccountingDaySchema.describe("UTC day of the story."),
  run_id: RunIdSchema,
  item_id: DigestItemIdSchema.describe("The story that set it off."),
  title: LineSchema,
  a: LineSchema,
  b: LineSchema,
  hidden: LineSchema.nullable().describe("Null now: the page draws no third line. Kept so earlier months still read."),
});
export type ThinklePageEntry = z.infer<typeof ThinklePageEntrySchema>;

export const ThinklePageMonthSchema = z.strictObject({
  version: z.literal(THINKLE_PAGE_VERSION),
  month: MonthStampSchema,
  entries: z.array(ThinklePageEntrySchema).max(31).describe("Newest first, one a day."),
}).superRefine((value, ctx) => {
  if (value.entries.some(entry => !entry.date.startsWith(value.month))) reject(ctx, "an entry is in its month", ["entries"]);
  if (value.entries.some((entry, index) => index > 0 && entry.date >= value.entries[index - 1]!.date)) {
    reject(ctx, "entries run newest first, one a day", ["entries"]);
  }
}).meta({
  version: THINKLE_PAGE_VERSION,
  readCompatibility: "every committed month is read, so a change migrates the old months",
  changelog: [{ version: THINKLE_PAGE_VERSION, change: "Declare one month of published thinkles." }],
});
export type ThinklePageMonth = z.infer<typeof ThinklePageMonthSchema>;
