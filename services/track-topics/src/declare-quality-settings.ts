/** Which topic-quality settings may config/topic-quality.json declare? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const SETTINGS_VERSION = "2026-12-29" as const;
export const QUALITY_SETTINGS_FILE = "config/topic-quality.json";

const relativePath = z.string().min(1).refine(path =>
  !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes(".."), "Must be a repository-relative path");
const count = z.int().nonnegative();
const similarityStep = z.number().gt(0).lt(1);
const similarity = z.number().min(0).max(1);
const UtcDay = z.iso.date();
const Window = z.strictObject({ from: UtcDay, to: UtcDay }).refine(window => window.from <= window.to,
  "A frozen window ends on or after the day it starts");

const JudgedSettingsSchema = z.strictObject({
  /** Past UTC days of cases, verdicts and trials a run reads. */
  lookback_days: z.int().positive().max(365),
  /** A run scores the verdicts of the council night this many days back, which has finished by then. */
  verdict_lag_days: z.int().positive().max(7),
  /** Days a drawn case waits for the judge before it may be drawn again. */
  redraw_after_days: z.int().positive().max(30),
  /** The window trials replay, and the one only the accept check reads. */
  tune: Window,
  holdout: Window,
  frozen_nightly: z.strictObject({ tune_joins: count, holdout_joins: count, tune_blocks: count, holdout_blocks: count }),
  /** How a day gap's quota of refused joins splits between near misses, rejections and shared rare names. */
  miss_split: z.strictObject({ near: z.number().min(0), rejected: z.number().min(0), rare: z.number().min(0) }),
  near_miss_margin: similarityStep,
  rejection_margin: similarityStep,
  rare_name_max_events: z.int().positive(),
  cross_cluster_days: z.int().nonnegative().max(14),
  join_trial_step: similarityStep,
  /**
   * A join floor step or scorer is held when it misses more judged joins than these reference floors miss on the same
   * cases, plus max_rise. Only a commit moves the reference, so adoptions cannot ratchet the ceiling up.
   */
  missed_join_ceiling: z.strictObject({
    reference_floors: z.strictObject({
      link_similarity: similarity, anchored_similarity: similarity, anchored_shared: z.int().positive(),
      founder_floor: similarity,
    }),
    max_rise: z.number().min(0).max(1),
  }),
  trial_expiry_days: z.int().positive().max(60),
  /** New cases one trial may ask the judge. */
  trial_new_cases: count,
  /** Judged tune cases a trial needs before it is decided. */
  min_trial_cases: z.int().positive(),
  /**
   * Judged joins to another event a fall in wrong joins needs before it may adopt, in a trial's tune cases and a
   * scorer's held-out joins: with one, every resample that draws it agrees and the interval collapses.
   */
  min_different_event_cases: z.int().positive(),
  /** Try other topic clustering settings on the frozen windows; off, a waiting trial is closed. */
  topic_trials: z.boolean(),
  /** Duplicate-topic pairs a topic setting trial asks of each side in each window. */
  topic_trial_duplicate_cases: count,
  /** A topic setting is held when fewer than this share of the current topics would keep their ID under it. */
  topic_trial_min_retention: z.number().min(0).max(1),
  /** Answered yes-or-no cases a second model family judges again each day; 0 turns the audit off. */
  audit_cases: count,
  bootstrap: z.strictObject({ resamples: z.int().min(100).max(10_000), confidence: z.number().gt(0.5).lt(1) }),
});
export type JudgedSettings = z.infer<typeof JudgedSettingsSchema>;

// Kept apart from config/track-topics.json, whose version change makes the next run cluster topics again.
export const QualitySettingsSchema = z.strictObject({
  version: z.literal(SETTINGS_VERSION),
  changelog: z.array(z.strictObject({ version: z.iso.date(), change: z.string().min(1) })).min(1).max(5),
  /** Null turns the labelled replay off. */
  labelled_pairs: z.strictObject({
    pairs_file: relativePath, occurrence_verdicts_file: relativePath, event_verdicts_file: relativePath,
  }).nullable(),
  /** Past UTC days of ledger rows the report compares against. */
  trend_days: z.int().positive().max(365),
  /** Null turns the judged cases, scores and trials off. */
  judged: JudgedSettingsSchema.nullable(),
}).refine(value => value.changelog[0]?.version === value.version, "The first changelog entry names this version");
export type QualitySettings = z.infer<typeof QualitySettingsSchema>;

export async function loadQualitySettings(root: string): Promise<QualitySettings> {
  return QualitySettingsSchema.parse(JSON.parse(await readFile(join(root, QUALITY_SETTINGS_FILE), "utf8")));
}
