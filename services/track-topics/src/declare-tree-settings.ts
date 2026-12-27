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
  /** A merge or split is applied once this many runs have proposed it. */
  merge_split_agreeing_runs: positive.max(10),
  /** Two events are compared for a merge only when their reports lie at most this many days apart. */
  merge_gap_days: z.number().nonnegative().max(3660),
  /** A name is rare, and so proposes a merge, when at most this many events use it. */
  merge_name_max_events: z.int().min(2).max(100),
  /** Rare names two events share before they are compared for a merge. */
  merge_shared_names: positive.max(20),
  /** A topic's heaviest names, weighed against the other topics' names. */
  topic_term_count: positive.max(100),
  /** Topics that are each other's nearest merge when this many of their heaviest names match. */
  topic_shared_terms: positive.max(100),
  /** Judge readings of a topic's odd-one-out questions needed before a split is considered. */
  intruder_min_readings: positive.max(100),
  /** A topic whose intruder the judge finds in less than this share of readings may split. */
  intruder_accuracy_floor: ratio,
  /** A split undoes a merge when it moves out clusters a merge of the last this many days moved in. */
  reversal_days: positive.max(3660),
  change_retention_days: positive.max(3660),
  change_months: positive.max(1200),
  vector_batch_rows: positive.max(10_000),
  graph_batch_records: positive.max(10_000),
}).refine(tree => tree.topic_shared_terms <= tree.topic_term_count, "topic_shared_terms is at most topic_term_count");
export type TreeSettings = z.infer<typeof TreeSettingsSchema>;
