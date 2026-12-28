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
  /** An event's second topic must hold it at least as close as this percentile of that topic's own events... */
  second_topic_percentile: z.number().min(0).max(100),
  /** ...and no further below its similarity to its primary topic than this. */
  second_topic_margin: ratio,
  /** An event's fading time, tau, is this many of its gaps between report days. */
  tau_median_multiple: z.number().positive().max(100),
  /** How many of an event's own gaps weigh as much as the median gap of the whole tree. */
  tau_prior_gaps: z.number().nonnegative().max(1000),
  tau_min_days: z.number().positive().max(3660),
  tau_max_days: z.number().positive().max(3660),
  /** Activity from which an event is active, and below which an active one fades. */
  active_enter: z.number().positive(),
  active_exit: z.number().positive(),
  /** A dormant event is below this activity and silent longer than the larger of the two silences. */
  dormant_below: z.number().positive(),
  dormant_after_days: z.number().nonnegative().max(3660),
  dormant_after_taus: z.number().nonnegative().max(100),
  /** A dormant event with fewer contributions keeps only its history. */
  signature_min_contributions: positive.max(1000),
  /** Most frequent entity names and words a signature holds. */
  signature_names: positive.max(100),
  signature_terms: positive.max(100),
  /** A dormant event's most frequent names, which the shared-name join rule compares. */
  recovery_rule_names: positive.max(100),
  /** Months of cold vectors kept; an older match embeds its founding story again. */
  anchor_months: positive.max(1200),
  signature_months: positive.max(1200),
  change_retention_days: positive.max(3660),
  change_months: positive.max(1200),
  vector_batch_rows: positive.max(10_000),
  graph_batch_records: positive.max(10_000),
  /** The console view: UTC days of lineage, and how many topics and events of each it lists. */
  view_days: positive.max(90),
  view_top_topics: positive.max(200),
  view_events_per_topic: positive.max(100),
  /** Newest UTC days whose story clusters the view lists with the judge's marks, and how much of each. */
  view_cluster_days: positive.max(14),
  view_day_clusters: positive.max(500),
  view_row_reports: positive.max(100),
  /** Story clusters one event's thread lists. */
  view_thread_clusters: positive.max(200),
}).refine(tree => tree.topic_shared_terms <= tree.topic_term_count, "topic_shared_terms is at most topic_term_count")
  .refine(tree => tree.tau_min_days <= tree.tau_max_days, "tau_min_days is at most tau_max_days")
  .refine(tree => tree.dormant_below <= tree.active_exit && tree.active_exit <= tree.active_enter,
    "activity thresholds run dormant_below, active_exit, active_enter")
  .refine(tree => tree.anchor_months <= tree.signature_months, "anchors are kept no longer than signatures");
export type TreeSettings = z.infer<typeof TreeSettingsSchema>;
