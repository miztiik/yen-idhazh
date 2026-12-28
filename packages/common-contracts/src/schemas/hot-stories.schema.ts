/** Which hot topics and events, and which of their recent stories, may the home page's hot-topic pill name? */
import { z } from "zod";
import { CountSchema, NonEmptySchema, PositiveCountSchema, reject } from "./primitives";
import { AccountingDaySchema, RecordedInstantSchema } from "./recorded-instant.schema";
import { TreeIdSchema } from "./tree-change.schema";

export const HOT_STORIES_VERSION = "2026-12-28" as const;
/** Where the list sits under the published folder, and so on the site. */
export const HOT_STORIES_PATH = "topics/hot-stories.json" as const;

export const HotEntrySchema = z.strictObject({
  entry_id: TreeIdSchema.describe("The hot topic's or event's tree ID."),
  kind: z.enum(["topic", "event"]),
  name: z.string().min(1).max(500).describe("The topic's checked name, or the event's headline."),
  window_hours: PositiveCountSchema.describe("Hours the counts cover; the window before is as long."),
  reports: CountSchema.describe("Reports in the window, a copy counted once."),
  outlets: CountSchema.describe("Publishers among those reports."),
  reports_before: CountSchema.describe("Reports in the window before."),
  outlets_before: CountSchema.describe("Publishers among the reports before."),
});
export type HotEntry = z.infer<typeof HotEntrySchema>;

export const HotStorySchema = z.strictObject({
  item_id: NonEmptySchema,
  date: AccountingDaySchema.describe("The published day that holds the item."),
  entry_id: TreeIdSchema,
});
export type HotStory = z.infer<typeof HotStorySchema>;

export const HotPillGateSchema = z.strictObject({
  open: z.boolean().describe("Whether readers see the pill."),
  clean_days: CountSchema.describe("Days measured with no broken tree rule, counted back from the newest."),
  judged_stories: CountSchema.describe("Pilled stories the judge settled in the gate's window."),
  judged_precision: z.number().min(0).max(1).nullable().describe("The share it confirmed; null when none is settled."),
});
export type HotPillGate = z.infer<typeof HotPillGateSchema>;

export const HotStoriesSchema = z.strictObject({
  version: z.literal(HOT_STORIES_VERSION),
  counted_at: RecordedInstantSchema.describe("The instant every activity and count was measured at."),
  stale_after_hours: z.number().positive().describe("A reader shows nothing from a list older than this."),
  gate: HotPillGateSchema,
  entries: z.array(HotEntrySchema).max(500),
  stories: z.array(HotStorySchema).max(20_000),
}).superRefine((list, ctx) => {
  const entries = new Set(list.entries.map(entry => entry.entry_id));
  if (entries.size !== list.entries.length) reject(ctx, "each hot topic or event is listed once", ["entries"]);
  if (list.stories.some(story => !entries.has(story.entry_id))) reject(ctx, "each story names a listed entry", ["stories"]);
  if (new Set(list.stories.map(story => `${story.date} ${story.item_id}`)).size !== list.stories.length) {
    reject(ctx, "a story wears at most one pill", ["stories"]);
  }
}).meta({
  version: HOT_STORIES_VERSION,
  readCompatibility: "current_only; every placement run replaces the whole list, and a reader ignores any other version",
  changelog: [{
    version: HOT_STORIES_VERSION,
    change: "Declare the hot list: its entries with their counts, the pilled stories and the gate.",
    why: "The home page shows a pill from one small committed list, so no published day is rewritten.",
  }],
});
export type HotStories = z.infer<typeof HotStoriesSchema>;
