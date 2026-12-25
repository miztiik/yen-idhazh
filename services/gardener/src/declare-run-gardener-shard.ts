/** What may a shard command say, and what does a shard's reply carry back: how each task ended, how its commit came to rest or why it did not, and nothing a file said? */
import {
  CodePlaceSchema, CommitShaSchema, ErrorTypeSchema, GardenerFaultSchema, MemberIdSchema, PrunableCollectionSchema, RecoveryNoteSchema,
  RelPathSchema, ShardLandingSchema, ShardStopSchema, SlugSchema, StopReasonSchema, TaskOutcomeSchema, reject,
} from "@idhazh/common-contracts";
import type { PeriodsTakenSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { MAX_LANDING_PATHS_NAMED } from "./declare-gardener-landing";
import { declareGardenerContract, GARDENER_SCHEMA_VERSION, GardenerDispatchSchema } from "./declare-gardener-protocol";
import { LANDING_CHECK_IDS } from "./declare-landing-checks";
import { SHARD_RUN_CHECK_IDS } from "./declare-shard-run";

// The most tasks one shard's reply can name and describe. A protocol constant and an estimate: the committed config
// lists 44 tasks and a wake deals them over at most 5 shards, so a reply holds about 9 and the whole list would be 44.
// 64 leaves room to add tasks before `shards` has to grow, and it bounds the reply, which is the sum of what each task
// says, by what the contract allows and not by what a wake happened to hold.
export const MAX_SHARD_TASKS = 64;

// A declaration's name: a slug, which a job's name already limits to 64 characters.
const TaskNameSchema = SlugSchema.max(64);
const count = z.int().min(0);

export const RunGardenerShardRequestSchema = z.strictObject({
  shard: z.int().min(0).describe("Which shard of the wake to run, counted from 0, in the plan this dispatch makes."),
  dispatch: GardenerDispatchSchema,
}).meta(declareGardenerContract("Declare the shard command."));
export type RunGardenerShardRequest = z.infer<typeof RunGardenerShardRequestSchema>;

// Every closed word a shard can be stopped by: the library's own, and the landing's. Each is a refusal a Python message
// said, with the message removed, so a reader of the exit status can still tell which check it was.
export const SHARD_CHECK_IDS = [...SHARD_RUN_CHECK_IDS, ...LANDING_CHECK_IDS] as const;
export const ShardCheckSchema = z.strictObject({
  id: z.enum(SHARD_CHECK_IDS).describe("Which check refused the shard."),
  task: TaskNameSchema.nullable().describe("The task the check names, or null when it names none."),
  path: RelPathSchema.nullable().describe("The repository path the check names, or null when it names none."),
});
export type ShardCheckReport = z.infer<typeof ShardCheckSchema>;

// One count for each list a compaction's pass keeps in `PeriodsTaken`: how many, never which.
const PERIOD_LISTS = [
  "days_packed", "days_retaken", "months_closed", "years_packed", "years_expired", "months_dropped", "raw_days_dropped",
  "empty_periods", "lost_days", "set_aside_paths",
] as const satisfies readonly (keyof typeof PeriodsTakenSchema.shape)[];
export const PeriodCountsSchema = z.strictObject(
  Object.fromEntries(PERIOD_LISTS.map(list => [list, count])) as Record<(typeof PERIOD_LISTS)[number], typeof count>,
);
export type PeriodCounts = z.infer<typeof PeriodCountsSchema>;

// What a pass handled without stopping, by note: the first subject it named and how many there were.
export const RecoveredSummarySchema = z.strictObject({
  note: RecoveryNoteSchema,
  first_subject: MemberIdSchema.describe("The first period or member the note is about."),
  count: z.int().min(1).describe("How many subjects the pass named under this note."),
});
export type RecoveredSummary = z.infer<typeof RecoveredSummarySchema>;

// The scalar cells of the task's finished event, its two lists as counts and its recoveries and periods as counts. No
// sentence and no list that grows: the full lists stay in the event, so a reply is bounded by what a task can say.
export const TaskSummarySchema = z.strictObject({
  task: TaskNameSchema,
  outcome: TaskOutcomeSchema.describe("How the task ended, in one word."),
  dry_run: z.boolean(),
  collection: PrunableCollectionSchema.nullable().describe("The GitHub collection a collection task takes members of, which says what `taken_count` counts."),
  taken_count: count.describe("How many the pass deleted, or would delete on a dry run."),
  written_count: count.describe("How many files the pass wrote, or would write on a dry run."),
  bytes_freed: count,
  stopped_because: StopReasonSchema,
  resume_from: MemberIdSchema.nullable().describe("Where the next pass starts, when this one stopped short."),
  fault: GardenerFaultSchema.nullable(),
  error: ErrorTypeSchema.nullable().describe("The type of the exception that stopped the task, if one did."),
  where: CodePlaceSchema.nullable().describe("Where in the code that exception was raised."),
  recovered: z.array(RecoveredSummarySchema).max(RecoveryNoteSchema.options.length)
    .describe("Each note the pass recorded instead of stopping, in the order it first met them."),
  periods: PeriodCountsSchema.nullable().describe("What a compaction did, by count. Null for other tasks."),
});
export type TaskSummary = z.infer<typeof TaskSummarySchema>;

const THROWN_STOPS: readonly string[] = ["listing-failed", "crashed"];

// Field for field the words of the shard's last event, with `check` and the commit it names beside them: what the
// owner needs to give the shard its exit status, its job summary and its one closing line, and nothing it would have
// to read a file for. The rules below are the event's own, which carry over, and two more of this reply's.
export const RunGardenerShardResultSchema = z.strictObject({
  version: z.literal(GARDENER_SCHEMA_VERSION),
  status: z.literal("ran"),
  shard: z.int().min(0),
  tasks: z.array(TaskNameSchema).min(1).max(MAX_SHARD_TASKS).describe("The tasks the shard was to run, in the order they run."),
  landing: ShardLandingSchema.nullable().describe("How the shard's commit came to rest on main. Null when it stopped first."),
  stopped_because: ShardStopSchema.nullable().describe("Why the shard stopped before its commit came to rest. Null when it did."),
  push_try: z.int().min(1).nullable().describe("The try the commit came to rest on, counted from 1. Set exactly when `landing` is."),
  push_tries: z.int().min(1).describe("The most tries the landing takes: `attempts` in the Gardener config."),
  commit: CommitShaSchema.length(40).nullable().describe("The commit that landed, or the tip of main that already held the shard's changes. Null for any other ending."),
  record: RelPathSchema.nullable().describe("The record the shard filed, relative to the repository. Null when it filed none."),
  stale_paths: z.array(RelPathSchema).max(MAX_LANDING_PATHS_NAMED)
    .describe("The first of the shard's paths main changed after the commit the shard ran on, sorted; listed exactly when `landing` is stale."),
  stale_count: count.describe("How many paths main changed, which is more than `stale_paths` holds when the list was cut. Zero unless `landing` is stale."),
  downloaded_bytes: count.nullable().describe("What the shard's tasks downloaded to read. Null when nothing measured it."),
  over_budget: z.boolean().describe("Whether that passed `max_downloaded_mb`; a shard over it is a code defect."),
  max_downloaded_mb: z.int().min(1).describe("The shard's download budget, in MB of 1024 x 1024 bytes."),
  check: ShardCheckSchema.nullable().describe("The check that refused the shard. Set exactly when `stopped_because` is `check-refused`."),
  error: ErrorTypeSchema.nullable().describe("The type of the exception that stopped the shard: the listing that failed, or one that escaped it. Never its text."),
  where: CodePlaceSchema.nullable().describe("Where in the code that exception was raised."),
  finished: z.array(TaskSummarySchema).max(MAX_SHARD_TASKS).describe("How each task that ran ended, in run order."),
}).superRefine((reply, ctx) => {
  if ((reply.landing === null) === (reply.stopped_because === null)) {
    reject(ctx, "a shard came to rest on main or says why it did not, never both and never neither", ["stopped_because"]);
  }
  if (reply.landing !== null && reply.record === null) {
    reject(ctx, "a commit that came to rest on main carries the shard's record", ["record"]);
  }
  if ((reply.landing === null) !== (reply.push_try === null)) {
    reject(ctx, "a landing names the try it came to rest on, and only a landing", ["push_try"]);
  }
  if (reply.push_try !== null && reply.push_try > reply.push_tries) {
    reject(ctx, `try ${reply.push_try} is past the ${reply.push_tries} tries allowed`, ["push_try"]);
  }
  if ((reply.stale_paths.length > 0) !== (reply.landing === "stale")) {
    reject(ctx, "the paths main changed are listed exactly when the shard is stale", ["stale_paths"]);
  }
  if (reply.landing === "stale"
    ? reply.stale_paths.length !== Math.min(reply.stale_count, MAX_LANDING_PATHS_NAMED)
    : reply.stale_count !== 0) {
    reject(ctx, "a stale shard names the first of the paths main changed and counts them all; any other shard counts none", ["stale_count"]);
  }
  if ((reply.error !== null) !== (reply.stopped_because !== null && THROWN_STOPS.includes(reply.stopped_because))) {
    reject(ctx, "an exception's type is named exactly when a listing failed or a crash stopped the shard", ["error"]);
  }
  if (reply.where !== null && reply.error === null) {
    reject(ctx, "a place in the code is named only beside the exception's type", ["where"]);
  }
  if (reply.over_budget && reply.downloaded_bytes === null) {
    reject(ctx, "a shard over its budget says what it downloaded", ["downloaded_bytes"]);
  }
  if ((reply.commit !== null) !== (reply.landing === "landed" || reply.landing === "already-on-main")) {
    reject(ctx, "a commit is named exactly when the shard landed or main already held its changes", ["commit"]);
  }
  if ((reply.check !== null) !== (reply.stopped_because === "check-refused")) {
    reject(ctx, "a check is named exactly when a check refused the shard", ["check"]);
  }
  if (reply.finished.length > reply.tasks.length || reply.finished.some((each, position) => each.task !== reply.tasks[position])) {
    reject(ctx, "the tasks that ran are the first of the shard's tasks, in order", ["finished"]);
  }
  if (reply.landing !== null && reply.finished.length !== reply.tasks.length) {
    reject(ctx, "a shard whose commit came to rest on main ran every task", ["finished"]);
  }
  if (reply.stopped_because === "listing-failed" && reply.finished.length > 0) {
    reject(ctx, "a shard that could not list its files ran no task", ["finished"]);
  }
  if (new Set(reply.tasks).size !== reply.tasks.length) reject(ctx, "a task runs once in a shard", ["tasks"]);
}).meta(declareGardenerContract("Declare the shard reply."));
export type RunGardenerShardResult = z.infer<typeof RunGardenerShardResultSchema>;
