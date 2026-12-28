/** What does the planner hand a shard about the topic tree's questions, and what does the shard hand back? */
import { z } from "zod";
import { Sha256Schema, SlugSchema, TreeJudgeTaskSchema, TreeSubjectRoleSchema } from "@idhazh/common-contracts";
import { DrawAttemptSchema, UtcDay } from "./declare-similarity-preparation";

export const TREE_FILE_VERSION = "2026-12-27" as const;

const PreparedSubjectSchema = z.strictObject({ story_key: Sha256Schema, day: UtcDay, role: TreeSubjectRoleSchema });
export type PreparedSubject = z.infer<typeof PreparedSubjectSchema>;

export const PreparedTreeCaseSchema = z.strictObject({
  case_id: SlugSchema,
  task: TreeJudgeTaskSchema,
  shard: z.int().nonnegative(),
  /** Read by settlement only; the shard never shows or compares it. */
  planted_expected: z.string().min(1).nullable(),
  /** The topic name a name_coverage or pill_check case asks about. */
  topic_name: z.string().min(1).nullable().default(null),
  /** The event answer a fact_check case asks about. */
  claim: z.string().min(1).nullable().default(null),
  subjects: z.array(PreparedSubjectSchema).min(1).max(12),
}).refine(held => (held.task === "name_coverage" || held.task === "pill_check") === (held.topic_name !== null)
  && (held.task === "fact_check") === (held.claim !== null)
  && (held.task === "name_coverage" ? held.subjects.length === 1 : held.task === "fact_check" || held.subjects.length >= 2),
"A name_coverage case names a topic and one story, a pill_check a subject and several, a fact_check claims an answer "
  + "its stories support or not; every other case compares several stories");
export type PreparedTreeCase = z.infer<typeof PreparedTreeCaseSchema>;

export const PreparedTreeCasesSchema = z.strictObject({
  version: z.literal(TREE_FILE_VERSION),
  ...DrawAttemptSchema.shape,
  shards: z.int().positive(),
  cases: z.array(PreparedTreeCaseSchema).min(1),
}).refine(file => new Set(file.cases.map(held => held.case_id)).size === file.cases.length
  && file.cases.every(held => held.shard < file.shards), "Prepared tree cases need distinct ids dealt to real shards");
export type PreparedTreeCases = z.infer<typeof PreparedTreeCasesSchema>;

export const TreeReadingSchema = z.strictObject({
  case_id: SlugSchema,
  answer: z.string().min(1).nullable(),
  answer_swapped: z.string().min(1).nullable(),
  readings_agree: z.boolean(),
  prompt_digest: Sha256Schema,
  decode_seconds: z.number().finite().nonnegative(),
});
export type TreeReading = z.infer<typeof TreeReadingSchema>;

export const TreeShardFileSchema = z.strictObject({
  version: z.literal(TREE_FILE_VERSION),
  ...DrawAttemptSchema.shape,
  work_part_index: z.int().nonnegative(),
  judge_model: SlugSchema,
  readings: z.array(TreeReadingSchema),
});
export type TreeShardFile = z.infer<typeof TreeShardFileSchema>;
