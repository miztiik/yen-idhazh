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
  /** Two story clusters are linked only when their meaning vectors are at least this close and they share a name. */
  relation_floor: ratio,
  /** The most story clusters one cluster links to. */
  edge_fanout: z.int().min(0).max(20),
  /** Off: the fixed join rule joins even when a fitted scorer is in force. */
  scorer_enforced: z.boolean(),
  change_retention_days: positive.max(3660),
  change_months: positive.max(1200),
  vector_batch_rows: positive.max(10_000),
  graph_batch_records: positive.max(10_000),
});
export type TreeSettings = z.infer<typeof TreeSettingsSchema>;
