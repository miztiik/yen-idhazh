/** What does a shard say when its tasks downloaded more than the shard may? */
import { z } from "zod";
import { RelPathSchema } from "./primitives";
import { GARDENER_EVENT_CONTRACT, GardenerSeveritySchema } from "./gardener-event-vocabulary.schema";

// The most folders the event names. A protocol constant.
export const MAX_HEAVIEST_FOLDERS_NAMED = 3;

// Said once, after the shard's tasks ran. Over its budget, a task downloaded without choosing by it: a code defect.
export const ShardOverDownloadBudgetDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  shard: z.int().min(0).describe("Which shard of the wake this is."),
  downloaded_bytes: z.int().min(0).describe("What the shard's tasks downloaded to read."),
  max_downloaded_mb: z.int().min(1).describe("The shard's download budget, in MB of 1024 x 1024 bytes."),
  heaviest_folders: z.array(z.strictObject({ folder: RelPathSchema, bytes: z.int().min(0) })).min(1).max(MAX_HEAVIEST_FOLDERS_NAMED)
    .describe("The folders the shard downloaded most under, heaviest first, ties by name."),
}).meta(GARDENER_EVENT_CONTRACT);
