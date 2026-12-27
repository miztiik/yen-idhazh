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
}).refine(tree => tree.tau_min_days <= tree.tau_max_days, "tau_min_days is at most tau_max_days")
  .refine(tree => tree.dormant_below <= tree.active_exit && tree.active_exit <= tree.active_enter,
    "activity thresholds run dormant_below, active_exit, active_enter")
  .refine(tree => tree.anchor_months <= tree.signature_months, "anchors are kept no longer than signatures");
export type TreeSettings = z.infer<typeof TreeSettingsSchema>;
