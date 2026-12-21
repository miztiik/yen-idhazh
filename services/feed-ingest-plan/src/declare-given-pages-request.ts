/** Which pages does a test name for the planner to read, and into how many shards are they dealt? */
import { CommitShaSchema, PositiveCountSchema, SlugSchema, UrlSchema } from "@idhazh/common-contracts";
import { z } from "zod";

export const GivenPageSchema = z.strictObject({
  feed_id: SlugSchema.describe("An active configured feed; it supplies the page's tier, weight and publisher."),
  url: UrlSchema.describe("The page to read, as the test names it."),
  title: z.string().trim().min(1).describe("The page's headline; the page's own is never used instead."),
});
export const GivenPagesRequestSchema = z.strictObject({
  execution: PositiveCountSchema.describe("The run's numeric address; with the UTC day it names the run."),
  commit: CommitShaSchema.describe("The commit that produced the selection."),
  shard_count: PositiveCountSchema.describe("How many workers the pages are dealt to, round robin, in the order named."),
  pages: z.array(GivenPageSchema).min(1),
});
export type GivenPage = z.infer<typeof GivenPageSchema>;
export type GivenPagesRequest = z.infer<typeof GivenPagesRequestSchema>;
