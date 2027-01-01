/** Which shapes does Thinkle read, and pass from one step to the next? */
import { z } from "zod";
import {
  AccountingDaySchema, CountSchema, DigestItemIdSchema, NonEmptySchema, SlugSchema, ThinklePageEntrySchema,
  ThinkleRunsRowContract,
} from "@idhazh/common-contracts";
import { DigestBandSchema } from "@idhazh/common-contracts/schemas/digest-day";
import { PersistedLedgerFileSchema } from "@idhazh/ledger-file-writer";

/** The fields Thinkle reads from a published story; the day file holds more. */
export const DayStorySchema = z.object({
  item_id: DigestItemIdSchema,
  title: NonEmptySchema,
  summary: z.string(),
  band: DigestBandSchema,
  same_story_as: DigestItemIdSchema.nullable().default(null),
  also_covered_by: CountSchema.nullable().default(null),
  story_newsrooms: CountSchema.nullable().default(null),
  sentiment: z.string().nullable().default(null),
  article_kind: z.string().nullable().default(null),
  published_at: z.string().nullable().default(null),
});
export type DayStory = z.infer<typeof DayStorySchema>;
export const DayStoriesSchema = z.object({ date: AccountingDaySchema, items: z.array(DayStorySchema) });

const UnitSchema = z.number().min(0).max(1);

export const ThinkleCandidateSchema = z.strictObject({
  item_id: DigestItemIdSchema.describe("The story, or the best-ranked story of a hot event."),
  title: NonEmptySchema.describe("The headline, or the hot event's name."),
  event_id: NonEmptySchema.nullable(),
  also: z.array(NonEmptySchema).describe("Other headlines of the same hot event."),
  story: z.string().describe("The start of the story's summary."),
  factors: z.array(z.strictObject({ name: SlugSchema, value: UnitSchema })),
  score: UnitSchema,
  rank: z.int().min(1),
});
export type ThinkleCandidate = z.infer<typeof ThinkleCandidateSchema>;

export const ThinkleRankingSchema = z.strictObject({
  items_in_day: CountSchema,
  items_set_aside: CountSchema,
  items_eligible: CountSchema,
  candidates: z.array(ThinkleCandidateSchema),
});
export type ThinkleRanking = z.infer<typeof ThinkleRankingSchema>;

export const THINKLE_API_VERSION = "2026-12-31" as const;

export const RankThinkleRequestSchema = z.strictObject({ date: AccountingDaySchema });

export const ScreenOfferSchema = z.strictObject({ item_id: DigestItemIdSchema, title: NonEmptySchema });
export type ScreenOffer = z.infer<typeof ScreenOfferSchema>;

export const ScreenThinkleRequestSchema = z.strictObject({
  date: AccountingDaySchema,
  offers: z.array(ScreenOfferSchema).min(1).max(2000),
});

export const ThinkleScreenSchema = z.strictObject({
  screened: CountSchema.describe("Offers read in batches that answered."),
  failed_batches: CountSchema,
  kept: z.array(DigestItemIdSchema).describe("Every batch's best first, then every batch's second."),
});
export type ThinkleScreen = z.infer<typeof ThinkleScreenSchema>;

export const PickThinkleRequestSchema = z.strictObject({
  date: AccountingDaySchema,
  items: z.array(ThinkleCandidateSchema).min(1).max(100),
});

export const ThinklePickSchema = z.strictObject({
  picked_by: z.enum(["model", "code"]),
  shown: z.array(DigestItemIdSchema).describe("Item ids in the order the picker read them."),
  ratings: z.array(z.int().min(0).max(3)).nullable()
    .describe("The model's 0-3 rating of each shown item; null when code picked."),
  picks: z.array(DigestItemIdSchema).max(5).describe("Best first."),
  reason: z.string().max(200).nullable(),
});
export type ThinklePick = z.infer<typeof ThinklePickSchema>;

export const WriteThinklesRequestSchema = z.strictObject({
  date: AccountingDaySchema,
  item: ThinkleCandidateSchema,
  real_names: z.array(z.string().max(80)).max(5).describe("Real names a judge caught in the last draft."),
  reasoning: z.boolean(),
});
export type WriteThinklesRequest = z.infer<typeof WriteThinklesRequestSchema>;

/** The words only: the model's cast and note on the mismatch are not kept. */
export const ThinkleDraftSchema = z.strictObject({
  item_id: DigestItemIdSchema,
  title: NonEmptySchema,
  a: NonEmptySchema,
  b: NonEmptySchema,
  hidden: z.string(),
});
export type ThinkleDraft = z.infer<typeof ThinkleDraftSchema>;

export const ThinkleHealthSchema = z.strictObject({
  version: z.literal(THINKLE_API_VERSION), status: z.literal("ok"), model_bound: z.boolean(),
});

export const JudgeThinklesRequestSchema = z.strictObject({
  date: AccountingDaySchema,
  item: ThinkleCandidateSchema.describe("The offer the draft retells."),
  draft: ThinkleDraftSchema,
});
export type JudgeThinklesRequest = z.infer<typeof JudgeThinklesRequestSchema>;

export const ThinkleJudgementSchema = z.strictObject({
  status: z.enum(["passed", "blocked", "judge_failed"]),
  block_reason: z.enum([
    "known_answers", "line_rejected", "real_names", "not_satire", "punches_down", "obeyed_story",
  ]).nullable(),
  draft: ThinkleDraftSchema.nullable().describe("The cleaned words; a dropped hidden line is empty."),
  real_names: z.array(z.string().max(80)).max(5),
  is_satire: z.boolean().nullable(),
  punches_down: z.boolean().nullable(),
  hidden_adds: z.boolean().nullable(),
  funny: UnitSchema.nullable(),
  bite: UnitSchema.nullable(),
  clarity: UnitSchema.nullable(),
  fit: UnitSchema.nullable(),
  composite: UnitSchema.nullable(),
});
export type ThinkleJudgement = z.infer<typeof ThinkleJudgementSchema>;

export const THINKLE_REFUSALS = {
  THINKLE_INVALID_REQUEST: 400,
  THINKLE_BODY_TOO_LARGE: 413,
  THINKLE_MODEL_UNAVAILABLE: 503,
  THINKLE_REPLY_REFUSED: 422,
  THINKLE_OPERATION_FAILED: 500,
} as const;
export type ThinkleRefusalCode = keyof typeof THINKLE_REFUSALS;
export const ThinkleRefusalCodeSchema = z.enum(Object.keys(THINKLE_REFUSALS) as [ThinkleRefusalCode, ...ThinkleRefusalCode[]]);
export const ThinkleRefusalSchema = z.strictObject({
  version: z.literal(THINKLE_API_VERSION), status: z.literal("refused"), code: ThinkleRefusalCodeSchema,
});

/** The model answered, but not in the shape asked for. */
export class ReplyRefused extends Error {}

export const THINKLE_RESULT_VERSION = "2026-12-31" as const;
export const PIPELINE_NAME = "thinkle";
export const RESULT_FILE = "result.json";

/** What a run leaves for the job that records it. */
export const ThinkleRunResultSchema = z.strictObject({
  version: z.literal(THINKLE_RESULT_VERSION),
  row: ThinkleRunsRowContract.schema,
  entry: ThinklePageEntrySchema.nullable().describe("The day's page entry; only a passed run has one."),
  telemetry: z.array(PersistedLedgerFileSchema).describe("Host fingerprint and task time files under the state root."),
}).superRefine((value, ctx) => {
  const { row, entry } = value;
  if ((entry === null) === (row.status === "passed")) ctx.addIssue({ code: "custom", message: "A passed run has an entry" });
  if (entry !== null && (entry.date !== row.date || entry.run_id !== row.run_id || entry.item_id !== row.written_item_id)) {
    ctx.addIssue({ code: "custom", path: ["entry"], message: "The entry belongs to another run or story" });
  }
});
export type ThinkleRunResult = z.infer<typeof ThinkleRunResultSchema>;
