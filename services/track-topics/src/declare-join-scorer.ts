/** What may the event-join scorer measure, what does a fitted one hold, and what must it clear before it joins? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import { z } from "zod";

export const JOIN_SCORER_FILE = "config/topic-join-scorer.json";
const SETTINGS_VERSION = "2026-12-27" as const;

/** One story cluster against one candidate event, each measured as the linker decides. */
export const JOIN_FEATURES = [
  /** Cosine of the cluster's centre to the event's founding story. */
  "founder_similarity",
  /** Cosine of the cluster's centre to the event's centre. */
  "similarity",
  /** Mean cosine of the cluster's centre to the event's contributions. */
  "member_similarity",
  /** TF-IDF cosine of their words and names. */
  "term_similarity",
  /** Share of the cluster's names, rarer ones counting more, that the event also holds. */
  "shared_entity_weight",
  /** 1 when both name a country in common, -1 when both name countries and none match, 0 when either names none. */
  "place_match",
  /** 1 when both state a date in common, -1 when both state dates and none match, 0 when either states none. */
  "time_overlap",
  /** Hours from the event's newest report to the cluster's first; negative when they ran together. */
  "publication_gap_hours",
  /** ln(1 + the silence before the cluster / the event's decay time tau). */
  "silence_ratio",
  /** The similarity less the best other candidate's, 0 standing for none. */
  "margin",
] as const;
export const JoinFeatureSchema = z.enum(JOIN_FEATURES);
export type JoinFeatureName = z.infer<typeof JoinFeatureSchema>;
export type JoinFeatures = Record<JoinFeatureName, number>;

/** The measures a stored join case kept; one it did not keep reads as 0. */
export const readJoinFeatures = (held: ReadonlyMap<string, number>) =>
  Object.fromEntries(JOIN_FEATURES.map(name => [name, held.get(name) ?? 0])) as JoinFeatures;

const numbers = z.array(z.number().finite()).min(1);

/** A logistic model over standardised features; a candidate joins when its probability reaches the cut. */
export const JoinScorerSchema = z.strictObject({
  features: z.array(JoinFeatureSchema).min(1),
  means: numbers,
  scales: z.array(z.number().positive()).min(1),
  weights: numbers,
  intercept: z.number().finite(),
  cut: z.number().gt(0).lt(1),
}).refine(scorer => [scorer.means, scorer.scales, scorer.weights].every(held => held.length === scorer.features.length),
  "A scorer holds one mean, scale and weight a feature");
export type JoinScorer = z.infer<typeof JoinScorerSchema>;

/** Weights and changes a scorer decided name it, so two versions are never compared. */
export const nameJoinScorer = (scorer: JoinScorer) =>
  `scorer-${createHash("sha256").update(canonicalSimilarityJson(scorer, false)).digest("hex").slice(0, 12)}`;

/** The metric each night's second-family audit of the scorer's joins is filed as. */
export const SCORER_AUDIT_METRIC = "event_join_audit_precision";

const positive = z.int().positive();

export const JoinScorerSettingsSchema = z.strictObject({
  version: z.literal(SETTINGS_VERSION),
  changelog: z.array(z.strictObject({ version: z.iso.date(), change: z.string().min(1) })).min(1).max(5),
  features: z.array(JoinFeatureSchema).min(1),
  /** Judged joins a fit needs, apart from the held-out ones. */
  min_cases: positive,
  /** Judged held-out joins a version needs before it may join. */
  min_holdout_joins: positive,
  /** The lower bound of a version's held-out precision at its cut must reach this. */
  precision_floor: z.number().gt(0).lt(1),
  /** The furthest one week's fit may move the cut from the version in force. */
  max_cut_step: z.number().gt(0).lt(1),
  /** Audited joins a version needs settled, over all its nights in force, before the audit may roll it back. */
  min_audit_joins: positive,
  fit_steps: positive.max(100_000),
  /** Gradient step on the mean of the fit cases. */
  learning_rate: z.number().positive().max(10),
}).refine(value => value.changelog[0]?.version === value.version, "The first changelog entry names this version")
  .refine(value => new Set(value.features).size === value.features.length, "Each feature is named once");
export type JoinScorerSettings = z.infer<typeof JoinScorerSettingsSchema>;

export async function loadJoinScorerSettings(root: string): Promise<JoinScorerSettings> {
  return JoinScorerSettingsSchema.parse(JSON.parse(await readFile(join(root, JOIN_SCORER_FILE), "utf8")));
}
