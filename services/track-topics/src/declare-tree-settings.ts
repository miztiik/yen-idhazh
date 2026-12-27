/** Which tree settings may the `tree` block of config/track-topics.json declare? */
import { z } from "zod";

const ratio = z.number().min(0).max(1);
const positive = z.int().positive();

export const TreeSettingsSchema = z.strictObject({
  /** A joining story cluster must be at least this close to an event's founder. */
  founder_floor: ratio,
  /** The newest contributions a joining cluster is compared with; it must pass against most of them. */
  recent_members: z.int().min(1).max(20),
  /** Candidate events each search channel returns for one arriving cluster. */
  retrieval_candidates: z.int().min(1).max(100),
  change_retention_days: positive.max(3660),
  change_months: positive.max(1200),
  vector_batch_rows: positive.max(10_000),
  graph_batch_records: positive.max(10_000),
});
export type TreeSettings = z.infer<typeof TreeSettingsSchema>;
