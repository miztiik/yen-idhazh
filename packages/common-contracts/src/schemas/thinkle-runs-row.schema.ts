/** What did one daily Thinkle run read, choose, write and decide? */
import { z } from "zod";
import {
  CountSchema, DigestItemIdSchema, NonEmptySchema, RunIdSchema, SchemaVersionSchema, SlugSchema, reject,
} from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const THINKLE_RUNS_ROW_VERSION = "2027-01-02" as const;

export const ThinkleRunStatusSchema = z.enum(["passed", "no_story", "blocked", "writer_failed", "judge_failed"]);
export type ThinkleRunStatus = z.infer<typeof ThinkleRunStatusSchema>;

const UnitScoreSchema = z.number().min(0).max(1);
const SecondsSchema = z.number().nonnegative();

export const ThinkleStorySchema = z.strictObject({
  item_id: DigestItemIdSchema.describe("The story, or the first story of a hot event."),
  title: NonEmptySchema.max(500).describe("The headline, or the hot event's name."),
  event_id: NonEmptySchema.nullable().describe("The hot event that groups it; null for a single story."),
  rank: z.int().min(1).describe("Code's order, 1 first."),
  shown_position: z.int().min(1).describe("Its place in the list the model read."),
  factors: z.array(z.strictObject({ name: SlugSchema, value: UnitScoreSchema }))
    .describe("Each ranking factor's value, named as in the settings."),
  score: UnitScoreSchema.describe("Weighted mean of the factors."),
  rating: UnitScoreSchema.nullable().describe("The model's 0-3 rating divided by 3; null when it gave none."),
});
export type ThinkleStory = z.infer<typeof ThinkleStorySchema>;

const thinkleRunCells = z.strictObject({
  version: SchemaVersionSchema.default(THINKLE_RUNS_ROW_VERSION),
  date: AccountingDaySchema.describe("UTC day the stories were published on."),
  run_id: RunIdSchema.describe("The run that made the choice."),
  status: ThinkleRunStatusSchema,
  block_reason: NonEmptySchema.max(200).nullable()
    .describe("Which check, verdict or limit stopped a run that did not pass."),
  items_in_day: CountSchema,
  items_set_aside: CountSchema.describe("Stories an exclusion dropped."),
  items_eligible: CountSchema,
  items_sent: CountSchema.describe("Items the pick read."),
  pick_by: z.enum(["model", "code"]).nullable(),
  picks: z.array(DigestItemIdSchema).max(5).describe("Chosen items, best first."),
  pick_reason: z.string().max(200).nullable().describe("Why the first pick, in the model's words."),
  written_item_id: DigestItemIdSchema.nullable(),
  writes: CountSchema.describe("Writing attempts, including a rewrite."),
  names_flagged: CountSchema.describe("Real names the judge caught across writes."),
  is_satire: z.boolean().nullable(),
  punches_down: z.boolean().nullable(),
  hidden_adds: z.boolean().nullable().default(null)
    .describe("Null now: no third line is written. Rows before then say whether it added a turn."),
  funny: UnitScoreSchema.nullable(),
  bite: UnitScoreSchema.nullable(),
  clarity: UnitScoreSchema.nullable(),
  fit: UnitScoreSchema.nullable(),
  composite: UnitScoreSchema.nullable().describe("Weighted mean of the four scores."),
  writer_model: NonEmptySchema.nullable(),
  judge_model: NonEmptySchema.nullable(),
  seconds_rank: SecondsSchema,
  seconds_pick: SecondsSchema,
  seconds_write: SecondsSchema,
  seconds_judge: SecondsSchema,
  stories: z.array(ThinkleStorySchema).max(100).describe("The items the pick read."),
  items_screened: CountSchema.nullable().default(null)
    .describe("Offers the model screened; null when it screened none and code's order stood."),
  seconds_screen: SecondsSchema.nullable().default(null),
});

type ScreeningCells = "items_screened" | "seconds_screen";
/** A row as any stored layout holds it: one written before screening has neither screening cell. */
export type StoredThinkleRunsRow =
  Omit<z.infer<typeof thinkleRunCells>, ScreeningCells> & Partial<Pick<z.infer<typeof thinkleRunCells>, ScreeningCells>>;

function checkThinkleRun(row: StoredThinkleRunsRow, ctx: z.RefinementCtx): void {
  if (row.stories.length !== row.items_sent) reject(ctx, "the stories are the items the pick read", ["stories"]);
  if (row.items_eligible !== row.items_in_day - row.items_set_aside) {
    reject(ctx, "every story is set aside or eligible", ["items_eligible"]);
  }
  if (row.items_sent > row.items_eligible) reject(ctx, "only an eligible story is read", ["items_sent"]);
  if ((row.items_screened ?? 0) > row.items_eligible) {
    reject(ctx, "only an eligible story is screened", ["items_screened"]);
  }
  const read = new Set(row.stories.map(story => story.item_id));
  if (read.size !== row.stories.length) reject(ctx, "a story is listed once", ["stories"]);
  if (row.picks.some(id => !read.has(id))) reject(ctx, "a pick names a story that was read", ["picks"]);
  if (row.written_item_id !== null && !read.has(row.written_item_id)) {
    reject(ctx, "the written story was read", ["written_item_id"]);
  }
  const reasoned = row.status === "blocked" || row.status === "writer_failed" || row.status === "judge_failed";
  if (reasoned && row.block_reason === null) reject(ctx, "a stopped run says what stopped it", ["block_reason"]);
  if (row.status !== "passed") return;
  if (row.block_reason !== null) reject(ctx, "a passed run was not stopped", ["block_reason"]);
  if ([row.written_item_id, row.is_satire, row.punches_down,
    row.funny, row.bite, row.clarity, row.fit, row.composite].some(value => value === null)) {
    reject(ctx, "a passed run names its story and every verdict", ["status"]);
  }
}

export const ThinkleRunsRowSchema = thinkleRunCells.superRefine(checkThinkleRun).meta({
  version: THINKLE_RUNS_ROW_VERSION,
  changelog: [{
    version: THINKLE_RUNS_ROW_VERSION,
    change: "A passed run no longer records whether a third line added a turn.",
    why: "The third line is gone; the column stays so earlier rows still read.",
  }, {
    version: "2027-01-01",
    change: "Record how many offers the model screened, and the time it took.",
    why: "The model now screens the whole day before it picks; older rows read both as null.",
  }, {
    version: "2026-12-31",
    change: "Declare one row per daily Thinkle run.",
    why: "The console shows whether it ran, what the model read and chose, and how the writing was judged.",
  }],
});
export type ThinkleRunsRow = z.infer<typeof thinkleRunCells>;
export const ThinkleRunsRowContract = { schemaVersion: THINKLE_RUNS_ROW_VERSION, schema: ThinkleRunsRowSchema } as const;

const UnscreenedThinkleRunsRowSchema = thinkleRunCells
  .omit({ items_screened: true, seconds_screen: true }).superRefine(checkThinkleRun);
/** Every stored layout a reader opens, current first; writers use only the current contract. */
export const ThinkleRunsRowReadContracts: { schema: z.ZodType<StoredThinkleRunsRow>; schemaVersion: string }[] = [
  ThinkleRunsRowContract,
  { schema: ThinkleRunsRowSchema, schemaVersion: "2027-01-01" },
  { schema: UnscreenedThinkleRunsRowSchema, schemaVersion: "2026-12-31" },
];
