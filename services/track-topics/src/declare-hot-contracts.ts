/** Which payloads cross the track-topics API to rank the grown tree's hot topics? */
import { HotEntrySchema, HotStorySchema, TreeIdSchema, TreeInstantSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { describePostRoute, describeSchema, StorySchema, TRACK_TOPICS_VERSION } from "./declare-topic-contracts";

const meta = {
  version: TRACK_TOPICS_VERSION,
  readCompatibility: "current_only; the API and its callers change together",
  changelog: [{ version: TRACK_TOPICS_VERSION, change: "Declare rank-hot-topics." }],
};

const version = z.literal(TRACK_TOPICS_VERSION);
const Count = z.int().nonnegative();

export const RankHotTopicsRequestSchema = z.strictObject({
  version,
  window: z.strictObject({ from: z.iso.date(), to: z.iso.date() }),
  stories: z.array(StorySchema).min(1),
  counted_at: TreeInstantSchema,
  /** Topics the last published list held as hot, which stay hot down to the exit ratio. */
  hot_topics: z.array(TreeIdSchema).max(500),
  /** Topic names the judge found too narrow, which no reader is shown. */
  refused_names: z.array(z.string().min(1).max(1000)).max(10_000),
}).meta(meta);
export type RankHotTopicsRequest = z.infer<typeof RankHotTopicsRequestSchema>;

export const RankHotTopicsResponseSchema = z.strictObject({
  version,
  entries: z.array(HotEntrySchema),
  stories: z.array(HotStorySchema),
  /** The newest published day's shown stories and how many wear a pill; null with no story shown. */
  home: z.strictObject({ date: z.iso.date(), stories: Count, pilled: Count }).nullable(),
}).meta(meta);
export type RankHotTopicsResponse = z.infer<typeof RankHotTopicsResponseSchema>;

export const RANK_HOT_TOPICS_PATH = `/api/${TRACK_TOPICS_VERSION}/rank-hot-topics` as const;

export function describeHotRoutes() {
  return {
    paths: { [RANK_HOT_TOPICS_PATH]: describePostRoute("RankHotTopicsRequest", "RankHotTopicsResponse") },
    schemas: {
      RankHotTopicsRequest: describeSchema(RankHotTopicsRequestSchema),
      RankHotTopicsResponse: describeSchema(RankHotTopicsResponseSchema),
    },
  };
}
