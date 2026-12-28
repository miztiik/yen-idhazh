/** How good were one Track topics run's topics and event links? */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, NonEmptySchema, RunIdSchema, SchemaVersionSchema, Sha256Schema,
} from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const TOPIC_QUALITY_ROW_VERSION = "2026-12-26" as const;

export const FitReasonSchema = z.enum(["first_run", "recipe_changed", "requested", "drift", "scheduled"]);
export type FitReason = z.infer<typeof FitReasonSchema>;

const count = (what: string) => CountSchema.describe(what);
const share = (what: string) => z.number().min(0).max(1).describe(what);
const optionalShare = (what: string) => z.number().min(0).max(1).nullable().describe(what);
const optionalScore = (what: string) => z.number().min(-1).max(1).nullable().describe(what);
const labelledCount = (what: string) => CountSchema.nullable().describe(what);

export const TopicQualityRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(TOPIC_QUALITY_ROW_VERSION),
  date: AccountingDaySchema.describe("UTC day the run started."),
  run_id: RunIdSchema.describe("The run that measured the map."),
  window_from: DateStampSchema.describe("First published UTC day the map reads."),
  window_to: DateStampSchema.describe("Last published UTC day the map reads."),
  fit_reason: FitReasonSchema.nullable().describe("Why topics were clustered again; null when saved topics were kept."),
  fitted_on: DateStampSchema.describe("Last window day, UTC, of the latest clustering; the fit measures are from then."),
  settings_version: NonEmptySchema.describe("Track topics settings version that built the map."),
  encoder_preset_sha256: Sha256Schema.describe("Encoder preset that embedded the stories."),
  stories: count("Stories in the map."),
  story_groups: count("Reports of one story counted once."),
  topics: count("Topics in the map."),
  events: count("Events in the map."),
  multi_report_events: count("Events with two or more reports."),
  outlier_share: share("Share of stories in no topic."),
  silhouette: optionalScore("Silhouette of the fit on its 5D projection."),
  dbcv: optionalScore("Density-based cluster validity of the fit."),
  coherence_cv: z.number().nullable().describe("C_v coherence of the fit's keywords."),
  keyword_diversity: share("Share of topic keywords that are unique."),
  largest_topic_share: share("Share of stories in the largest topic."),
  label_faithfulness: optionalScore("Median cosine of each model topic name to its topic centre."),
  label_parse_rate: optionalShare("Share of model replies that parsed."),
  digest_pass_rate: optionalShare("Share of event digests that passed the fact checks."),
  new_unassigned_share: optionalShare("Share of new story groups that fit no saved topic; null on a fit."),
  near_copy_pairs: count("Story pairs inside a topic that are near copies."),
  related_pairs: count("Story pairs inside a topic that are related but not copies."),
  multi_day_events: count("Events whose reports fall on two or more UTC days."),
  events_longer_than_join_window: count("Events that span longer than the join window."),
  longest_event_days: count("UTC days covered by the longest event."),
  repeated_headline_events: count("Events holding reports from different days whose headlines match without numbers and dates."),
  labelled_reports: labelledCount("Labelled reports replayed; null when the replay did not run."),
  labelled_same_pairs: labelledCount("Report pairs labelled as one event."),
  labelled_different_pairs: labelledCount("Report pairs labelled as different events."),
  b_cubed_precision: optionalShare("B-Cubed precision of replayed events against the labels."),
  b_cubed_recall: optionalShare("B-Cubed recall of replayed events against the labels."),
  b_cubed_f1: optionalShare("B-Cubed F1 of replayed events against the labels."),
  ceaf_e_f1: optionalShare("CEAF-e F1 of replayed events against the labels."),
  wrong_join_share: optionalShare("Share of different-event pairs joined into one event."),
  missed_join_share: optionalShare("Share of same-event pairs left in different events."),
  next_day_wrong_join_share: optionalShare("Wrong joins among pairs published on different UTC days."),
  next_day_missed_join_share: optionalShare("Missed joins among pairs published on different UTC days."),
  near_copy_precision: optionalShare("Share of labelled pairs at or above the near-copy similarity that are one event."),
  near_copy_labelled_pairs: labelledCount("Labelled pairs at or above the near-copy similarity."),
}).meta({
  version: TOPIC_QUALITY_ROW_VERSION,
  changelog: [{
    version: TOPIC_QUALITY_ROW_VERSION,
    change: "Initial shape: topic measures, event-chain measures and labelled event-linking scores.",
    why: "Keeps topic quality beyond the 90-day artifacts so a change in linking can be compared.",
  }],
});
export type TopicQualityRow = z.infer<typeof TopicQualityRowSchema>;
export const TopicQualityRowContract = {
  schemaVersion: TOPIC_QUALITY_ROW_VERSION, schema: TopicQualityRowSchema,
} as const;
