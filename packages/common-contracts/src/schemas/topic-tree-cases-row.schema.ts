/** Which question did one topic run ask the judge about its tree, and how was it drawn? */
import { z } from "zod";
import { TreeJudgeTaskSchema, TreeSubjectRoleSchema } from "../tree-judge/declare-tree-judge";
import { CountSchema, NonEmptySchema, RunIdSchema, SchemaVersionSchema, Sha256Schema, SlugSchema, reject } from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";
import { MetricPopulationSchema } from "./topic-metrics-row.schema";

export const TOPIC_TREE_CASES_ROW_VERSION = "2026-12-29" as const;
/** The layout written before claim. */
export const TOPIC_TREE_CASES_VERSION_WITHOUT_CLAIM = "2026-12-28" as const;
/** The layout written before topic_name. */
export const TOPIC_TREE_CASES_VERSION_WITHOUT_NAME = "2026-12-27" as const;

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

const treeCaseCells = z.strictObject({
  version: SchemaVersionSchema.default(TOPIC_TREE_CASES_ROW_VERSION),
  date: AccountingDaySchema.describe("UTC day the topic run drew the case."),
  run_id: RunIdSchema.describe("The topic run that drew it."),
  case_id: SlugSchema.describe("The question itself, so the same question keeps one id; planted-<id> for a planted case."),
  task: TreeJudgeTaskSchema,
  subject_ids: z.array(TreeSubjectSchema).describe("The stories asked about, empty for a planted case."),
  features: z.array(TreeFeatureSchema).describe("What the linker knew when it made the decision."),
  day_gap: CountSchema.describe("UTC days between the stories the question compares."),
  sampling_probability: z.number().gt(0).max(1).describe("The chance this case had of being drawn from its stratum."),
  planted_expected: NonEmptySchema.nullable().describe("The known answer of a planted case; null for a real one."),
  window: MetricPopulationSchema.describe("The live tree, or a frozen tune or holdout window."),
  topic_name: NonEmptySchema.nullable().default(null).describe(
    "The topic name a drawn name_coverage case asks about, or the hot name a drawn pill_check does; null for others."),
  claim: NonEmptySchema.nullable().default(null)
    .describe("The event answer a drawn fact_check case asks about, such as Who: Acme; null for every other case."),
});
type TreeCaseCells = z.infer<typeof treeCaseCells>;
/** A row as stored: one written before topic_name or claim lacks it. */
export type StoredTopicTreeCasesRow = Omit<TreeCaseCells, "topic_name" | "claim">
  & Partial<Pick<TreeCaseCells, "topic_name" | "claim">>;

function checkTreeCase(row: StoredTopicTreeCasesRow, ctx: z.RefinementCtx): void {
  const planted = row.planted_expected !== null;
  if (planted !== row.case_id.startsWith("planted-")) reject(ctx, "only a planted case carries a known answer", ["planted_expected"]);
  if (planted !== (row.subject_ids.length === 0)) reject(ctx, "a planted case names no published story; a real one does", ["subject_ids"]);
  const named = (row.task === "name_coverage" || row.task === "pill_check") && !planted;
  if (((row.topic_name ?? null) !== null) !== named) {
    reject(ctx, "only a drawn name_coverage or pill_check case names a subject", ["topic_name"]);
  }
  if (((row.claim ?? null) !== null) !== (row.task === "fact_check" && !planted)) {
    reject(ctx, "only a drawn fact_check case claims an answer", ["claim"]);
  }
}

export const TopicTreeCasesRowSchema = treeCaseCells.superRefine(checkTreeCase).meta({
  version: TOPIC_TREE_CASES_ROW_VERSION,
  changelog: [
    {
      version: TOPIC_TREE_CASES_ROW_VERSION,
      change: "Add claim, the event answer a drawn fact_check case asks about.",
      why: "The judge asks whether an event's reports support it, so the case keeps the answer; older rows read as null.",
    },
    {
      version: TOPIC_TREE_CASES_VERSION_WITHOUT_CLAIM,
      change: "A pill_check case names its hot topic or event in topic_name.",
      why: "The judge checks that a pilled story belongs under the name a reader is shown.",
    },
    {
      version: TOPIC_TREE_CASES_VERSION_WITHOUT_CLAIM,
      change: "Add topic_name, the topic name a drawn name_coverage case asks about.",
      why: "The judge asks whether the name covers a headline, so the case keeps the name; older rows read as null.",
    },
    {
      version: TOPIC_TREE_CASES_VERSION_WITHOUT_NAME,
      change: "Initial shape: one judge question per row, with its stories, features and draw.",
      why: "Judged answers score any setting by replaying it.",
    },
  ],
});
export type TopicTreeCasesRow = TreeCaseCells;
export const TopicTreeCasesRowContract = {
  schemaVersion: TOPIC_TREE_CASES_ROW_VERSION, schema: TopicTreeCasesRowSchema,
} as const;
const RowBeforeClaimSchema = treeCaseCells.omit({ claim: true }).superRefine(checkTreeCase);
const RowBeforeTopicNameSchema = treeCaseCells.omit({ topic_name: true, claim: true }).superRefine(checkTreeCase);
/** Every stored layout a reader opens, current first; writers use only the current contract. */
export const TopicTreeCasesRowReadContracts: { schema: z.ZodType<StoredTopicTreeCasesRow>; schemaVersion: string }[] = [
  TopicTreeCasesRowContract,
  { schema: RowBeforeClaimSchema, schemaVersion: TOPIC_TREE_CASES_VERSION_WITHOUT_CLAIM },
  { schema: RowBeforeTopicNameSchema, schemaVersion: TOPIC_TREE_CASES_VERSION_WITHOUT_NAME },
];
