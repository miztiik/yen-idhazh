/** Which shapes does Thinkle read, and pass from one step to the next? */
import { z } from "zod";
import {
  AccountingDaySchema, CountSchema, DigestItemIdSchema, NonEmptySchema, SlugSchema,
} from "@idhazh/common-contracts";
import { DigestBandSchema } from "@idhazh/common-contracts/schemas/digest-day";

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
