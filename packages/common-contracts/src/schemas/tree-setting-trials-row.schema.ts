/** Which grouping setting was tried on the topic tree, what did it gain, and is it in force? */
import { z } from "zod";
import { MetricLevelSchema } from "./config-files/topic-metrics.schema";
import { NonEmptySchema, RunIdSchema, SchemaVersionSchema, Sha256Schema, reject } from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const TREE_SETTING_TRIALS_ROW_VERSION = "2026-12-28" as const;
/** Rows written when every climb metric was one where higher is better, so their gain reads the same. */
export const TREE_SETTING_TRIALS_VERSION_BEFORE_IMPROVEMENT_GAIN = "2026-12-27" as const;

/**
 * tried: waiting for its cases to be judged; held: decided, the setting in force stays; active: adopted, the next run
 * uses it; rolled_back: an adopted setting that stopped being used.
 */
export const TreeTrialStatusSchema = z.enum(["tried", "active", "held", "rolled_back"]);
export type TreeTrialStatus = z.infer<typeof TreeTrialStatusSchema>;

export const TreeSettingTrialsRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(TREE_SETTING_TRIALS_ROW_VERSION),
  date: AccountingDaySchema.describe("UTC day the run wrote this state."),
  run_id: RunIdSchema.describe("The topic run that wrote it."),
  trial_id: z.uuid().describe("One candidate setting against one setting in force, on one frozen window."),
  level: MetricLevelSchema.describe("The part of the tree the setting groups."),
  setting: NonEmptySchema.describe("The overrides to config/track-topics.json, as canonical JSON."),
  setting_digest: Sha256Schema.describe("Digest of the grouping settings with the overrides applied."),
  gain: z.number().finite().nullable().describe(
    "How much better the candidate's climb metric is than that of the setting in force, on tune; above zero is better."),
  gain_low: z.number().finite().nullable(),
  gain_high: z.number().finite().nullable(),
  status: TreeTrialStatusSchema,
  reason: NonEmptySchema.describe("Why it has this status."),
}).superRefine((row, ctx) => {
  const bounds = [row.gain, row.gain_low, row.gain_high].filter(value => value !== null).length;
  if (bounds !== 0 && bounds !== 3) reject(ctx, "a gain carries its interval, and an interval its gain", ["gain"]);
  else if (row.gain_low !== null && row.gain_high !== null && row.gain_low > row.gain_high) {
    reject(ctx, "an interval's low is not above its high", ["gain_low"]);
  }
}).meta({
  version: TREE_SETTING_TRIALS_ROW_VERSION,
  changelog: [{
    version: TREE_SETTING_TRIALS_ROW_VERSION,
    change: "gain is how much better the candidate is, so a climb metric where lower is better still gains above zero.",
    why: "Event joins now climb on wrong joins. Older rows climbed on metrics where higher is better, so they keep their meaning.",
  }, {
    version: TREE_SETTING_TRIALS_VERSION_BEFORE_IMPROVEMENT_GAIN,
    change: "Initial shape: one row per state of one trial.",
    why: "A setting changes only on judged evidence, and every change is kept.",
  }],
});
export type TreeSettingTrialsRow = z.infer<typeof TreeSettingTrialsRowSchema>;
export const TreeSettingTrialsRowContract = {
  schemaVersion: TREE_SETTING_TRIALS_ROW_VERSION, schema: TreeSettingTrialsRowSchema,
} as const;
/** Every stored layout a reader opens, current first; writers use only the current contract. */
export const TreeSettingTrialsRowReadContracts: { schema: z.ZodType<TreeSettingTrialsRow>; schemaVersion: string }[] = [
  TreeSettingTrialsRowContract,
  { schema: TreeSettingTrialsRowSchema, schemaVersion: TREE_SETTING_TRIALS_VERSION_BEFORE_IMPROVEMENT_GAIN },
];
