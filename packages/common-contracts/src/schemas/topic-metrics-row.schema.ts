/** What did one run measure for one topic-tree metric? */
import { z } from "zod";
import { MetricIdSchema, MetricLevelSchema } from "./config-files/topic-metrics.schema";
import { DateStampSchema, NonEmptySchema, RunIdSchema, SchemaVersionSchema, Sha256Schema, reject } from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const TOPIC_METRICS_ROW_VERSION = "2026-12-27" as const;

export const MetricPopulationSchema = z.enum(["live", "tune", "holdout"]);
export type MetricPopulation = z.infer<typeof MetricPopulationSchema>;

export const TopicMetricsRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(TOPIC_METRICS_ROW_VERSION),
  date: AccountingDaySchema.describe("UTC day the run started."),
  run_id: RunIdSchema.describe("The run that measured."),
  metric_id: MetricIdSchema.describe("The metric's id in config/topic-metrics.json."),
  metric_version: DateStampSchema.describe("The registry version of the metric's definition."),
  level: MetricLevelSchema.describe("The part of the tree measured."),
  population: MetricPopulationSchema.describe("The live tree, or a frozen tune or holdout replay."),
  numerator: z.number().finite().describe("The value times its denominator, so runs combine by summing both."),
  denominator: z.number().positive().describe("What the value is averaged over; 1 for a single number."),
  interval_low: z.number().finite().nullable().describe("Lower bound of the value's interval; null without one."),
  interval_high: z.number().finite().nullable().describe("Upper bound of the value's interval; null without one."),
  setting_digest: Sha256Schema.describe("Digest of the grouping settings measured."),
  judge_fingerprint: NonEmptySchema.nullable().describe("The judge model and prompt behind the value; null for code."),
}).superRefine((row, ctx) => {
  const [low, high] = [row.interval_low, row.interval_high];
  if ((low === null) !== (high === null)) reject(ctx, "an interval has both bounds or neither", ["interval_low"]);
  else if (low !== null && high !== null && low > high) reject(ctx, "an interval's low is not above its high", ["interval_low"]);
}).meta({
  version: TOPIC_METRICS_ROW_VERSION,
  changelog: [{
    version: TOPIC_METRICS_ROW_VERSION,
    change: "Initial shape: one row per metric, population, setting and judge.",
    why: "A new metric is a registry entry, not a new column.",
  }],
});
export type TopicMetricsRow = z.infer<typeof TopicMetricsRowSchema>;
export const TopicMetricsRowContract = {
  schemaVersion: TOPIC_METRICS_ROW_VERSION, schema: TopicMetricsRowSchema,
} as const;
