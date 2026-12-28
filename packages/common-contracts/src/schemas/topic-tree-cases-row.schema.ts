/** Which question did one topic run ask the judge about its tree, and how was it drawn? */
import { z } from "zod";
import { holdsNameFeature, readTopicName } from "../tree-judge/carry-topic-name";
import { TreeJudgeTaskSchema, TreeSubjectRoleSchema } from "../tree-judge/declare-tree-judge";
import { CountSchema, NonEmptySchema, RunIdSchema, SchemaVersionSchema, Sha256Schema, SlugSchema, reject } from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";
import { MetricPopulationSchema } from "./topic-metrics-row.schema";

export const TOPIC_TREE_CASES_ROW_VERSION = "2026-12-28" as const;

export const TreeSubjectSchema = z.strictObject({
  story_key: Sha256Schema.describe("SHA-256 of the story's source URL."),
  day: AccountingDaySchema.describe("The published day the judge reads its text from."),
  role: TreeSubjectRoleSchema,
  story_cluster_id: NonEmptySchema.nullable().describe("Its story cluster when the case was drawn."),
  event_id: NonEmptySchema.nullable().describe("Its event when the case was drawn."),
});
export type TreeSubject = z.infer<typeof TreeSubjectSchema>;

export const TreeFeatureSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/),
  value: z.number().finite(),
});
export type TreeFeature = z.infer<typeof TreeFeatureSchema>;

export const TopicTreeCasesRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(TOPIC_TREE_CASES_ROW_VERSION),
  date: AccountingDaySchema.describe("UTC day the topic run drew the case."),
  run_id: RunIdSchema.describe("The topic run that drew it."),
  case_id: SlugSchema.describe("The question itself, so the same question keeps one id; planted-<id> for a planted case."),
  task: TreeJudgeTaskSchema,
  subject_ids: z.array(TreeSubjectSchema).describe("The stories asked about, empty for a planted case."),
  features: z.array(TreeFeatureSchema).describe(
    "What the linker knew when it made the decision; a drawn name_coverage or pill_check case spells its name here."),
  day_gap: CountSchema.describe("UTC days between the stories the question compares."),
  sampling_probability: z.number().gt(0).max(1).describe("The chance this case had of being drawn from its stratum."),
  planted_expected: NonEmptySchema.nullable().describe("The known answer of a planted case; null for a real one."),
  window: MetricPopulationSchema.describe("The live tree, or a frozen tune or holdout window."),
}).superRefine((row, ctx) => {
  const planted = row.planted_expected !== null;
  if (planted !== row.case_id.startsWith("planted-")) reject(ctx, "only a planted case carries a known answer", ["planted_expected"]);
  if (planted !== (row.subject_ids.length === 0)) reject(ctx, "a planted case names no published story; a real one does", ["subject_ids"]);
  const named = (row.task === "name_coverage" || row.task === "pill_check") && !planted;
  if (named ? readTopicName(row.features) === null : holdsNameFeature(row.features)) {
    reject(ctx, "only a drawn name_coverage or pill_check case spells a name, one code point a feature", ["features"]);
  }
}).meta({
  version: TOPIC_TREE_CASES_ROW_VERSION,
  changelog: [
    {
      version: TOPIC_TREE_CASES_ROW_VERSION,
      change: "A pill_check case spells the hot topic's or event's name as a name check does.",
      why: "The judge checks that a pilled story belongs under the name a reader is shown.",
    },
    {
      version: "2026-12-27",
      change: "Initial shape: one judge question per row, with its stories, features, draw and any topic name it asks about.",
      why: "Judged answers score any setting by replaying it.",
    },
  ],
});
export type TopicTreeCasesRow = z.infer<typeof TopicTreeCasesRowSchema>;
export const TopicTreeCasesRowContract = {
  schemaVersion: TOPIC_TREE_CASES_ROW_VERSION, schema: TopicTreeCasesRowSchema,
} as const;
