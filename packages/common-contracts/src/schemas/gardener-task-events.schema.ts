/** What do the data of the two events that bracket one Gardener task, its plan and its finish, say? */
import { z } from "zod";
import { DateStampSchema, RunIdSchema, SlugSchema } from "./primitives";
import { MemberIdSchema, RecoverySchema } from "./collection-prune-row.schema";
import { GardenerFaultSchema, StopReasonSchema } from "./gardener-fault.schema";
import {
  CodePlaceSchema, ErrorTypeSchema, GARDENER_EVENT_CONTRACT, GardenerSeveritySchema, MaintenanceFailureCodeSchema,
  MaintenanceStageSchema, PeriodStampSchema, TaskOutcomeSchema,
} from "./gardener-event-vocabulary.schema";
import { PeriodsTakenSchema } from "./gardener-compaction-events.schema";
import { PrunableCollectionSchema, TaskKindSchema } from "./gardener-task.schema";

// No field holds text the gardener read: a period, a member's id, a count, a closed word, a path the gardener
// named, and an exception's type and place in this code - never an exception's message (Guardrail 11).
export const TaskPlannedDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  task: SlugSchema.describe("The task, as its declaration is named."),
  kind: TaskKindSchema,
  shard: z.int().min(0).describe("Which shard of the wake runs it."),
  run_id: RunIdSchema,
  attempt: z.int().min(1),
  today: DateStampSchema.describe("The wake's UTC day, which every age is counted from."),
  operator_range: z.tuple([PeriodStampSchema, PeriodStampSchema]).nullable()
    .describe("The first and last UTC day or month a person named for this run, or null on a scheduled wake."),
  declared: z.record(z.string(), z.json())
    .describe("Every knob of the task's declaration, as the declaration says it. Not what it owns, reads or appends to, nor its prose."),
  absent: z.array(z.string()).describe("Folders the declaration names that the commit does not hold yet."),
}).meta(GARDENER_EVENT_CONTRACT);

export const TaskFinishedDataSchema = z.strictObject({
  severity: GardenerSeveritySchema,
  task: SlugSchema,
  outcome: TaskOutcomeSchema.describe("How it ended, in one word."),
  dry_run: z.boolean(),
  seen: z.int().min(0).describe("Members or files the pass read or weighed."),
  selected: z.int().min(0).describe("Members or files the window held."),
  collection: PrunableCollectionSchema.nullable().default(null)
    .describe("The GitHub collection a collection task takes members of, which says what `taken` holds. Null when `taken` holds files."),
  taken: z.array(z.string()).describe("What the pass deleted, or would delete on a dry run: member ids, or files relative to the repository."),
  written: z.array(z.string()).describe("Files the pass wrote, or would write on a dry run, relative to the repository."),
  bytes_freed: z.int().min(0),
  stopped_because: StopReasonSchema,
  resume_from: MemberIdSchema.nullable().default(null).describe("Where the next pass starts, when this one stopped short."),
  handled_through: DateStampSchema.nullable().default(null),
  fault: GardenerFaultSchema.nullable().default(null),
  error: ErrorTypeSchema.nullable().default(null).describe("The type of the exception that stopped the task, if one did."),
  where: CodePlaceSchema.nullable().default(null).describe("Where in the code that exception was raised."),
  writer_failure: z.strictObject({ stage: MaintenanceStageSchema, code: MaintenanceFailureCodeSchema }).nullable().default(null)
    .describe("Where the ledger file writer failed without refusing, when that stopped the task. The Python line has no such field."),
  recovered: z.array(RecoverySchema).describe("Each fault the pass recorded instead of stopping, in the order it met them."),
  next: z.string().min(1).describe("What happens next, for a person."),
  pages_read: z.int().min(0).nullable().default(null).describe("Pages the listing read. Null for a listing with no pages."),
  duration_ms: z.int().min(0),
  periods: PeriodsTakenSchema.nullable().default(null).describe("What a compaction did, period by period. Null for other tasks."),
}).meta(GARDENER_EVENT_CONTRACT);
