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
  /** Share of equal MinHash positions from which two complete fingerprints count as one text. */
  fingerprint_match_floor: ratio,
  /** Two story clusters are linked only when their meaning vectors are at least this close and they share a name. */
  relation_floor: ratio,
  /** The most story clusters one cluster links to. */
  edge_fanout: z.int().min(0).max(20),
  /** Off: the fixed join rule joins even when a fitted scorer is in force. */
  scorer_enforced: z.boolean(),
  /** spaCy entity labels that name a specific actor, place or thing. */
  name_labels: z.array(z.string().regex(/^[A-Z_]{1,32}$/)).min(1),
  change_retention_days: positive.max(3660),
  change_months: positive.max(1200),
  vector_batch_rows: positive.max(10_000),
  graph_batch_records: positive.max(10_000),
  facts: z.strictObject({
    /** Story-facts artifacts made within this many days are read; GitHub keeps them for 7. */
    lookback_days: positive.max(90),
    /** Only artifacts of runs on this branch of this repository are trusted. */
    branch: z.string().min(1).max(200),
  }),
});
export type TreeSettings = z.infer<typeof TreeSettingsSchema>;
