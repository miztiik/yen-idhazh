/** Which accept and refuse answers, JSON Schemas and vocabularies do the Gardener's TypeScript contracts give the Python binding tests? */
import { z } from "zod";
import {
  COLLECTION_PRUNE_ROW_VERSION, CORPUS_SQUASH_CHECKPOINT_VERSION, CollectionPruneRowSchema, CompactionStepSchema,
  CorpusSquashCheckpointSchema, DEFAULT_DAY_LOOKBACK_PERIODS, DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS,
  DEFAULT_MARK_LOOKBACK_DAYS, DEFAULT_MAX_DOWNLOADED_MB,
  DEFAULT_MONTH_LOOKBACK_PERIODS, GARDENER_EVENT_DATA_SCHEMAS, GARDENER_EVENT_TYPES, GITHUB_RERUN_DAYS,
  GardenerConfigSchema, GardenerFaultSchema, GardenerPlanSchema, JANUARY_DAYS, LedgerFaultSchema,
  PUBLICATION_RECEIPT_VERSION, PeriodsTakenSchema, PrunableCollectionSchema, PublicationReceiptSchema,
  RecoveryNoteSchema, ShardLandingSchema, ShardStopSchema, StartReasonSchema, StepChoiceSchema, StopReasonSchema,
  TaskKindSchema, TaskLifecycleStatusSchema, TaskOutcomeSchema, TaskPolicySchema, lookbackPeriodsOf, stopFor,
} from "../src/index";
import type { GardenerEventName } from "../src/index";

const answered = {
  config: GardenerConfigSchema, plan: GardenerPlanSchema, row: CollectionPruneRowSchema,
  checkpoint: CorpusSquashCheckpointSchema, receipt: PublicationReceiptSchema,
} as const;
type Family = keyof typeof answered;

// Each family's cases arrive as JSON on stdin; each answer is whether the schema accepted it and the value it kept.
function answer(family: Family, cases: unknown[]) {
  return cases.map(value => {
    const parsed = answered[family].safeParse(value);
    return parsed.success ? { accepted: true, value: parsed.data } : { accepted: false };
  });
}

// A task also answers how many earlier periods its pass looks back over, the number Pydantic derives as
// `lookback_periods`; it is left out of the kept value, so the Python model's own dump is what is compared.
function answerTasks(cases: unknown[]) {
  return cases.map(value => {
    const parsed = TaskPolicySchema.safeParse(value);
    return parsed.success
      ? { accepted: true, value: parsed.data, lookback_periods: lookbackPeriodsOf(parsed.data) }
      : { accepted: false };
  });
}

const stdin = await Bun.stdin.json() as Partial<Record<Family, unknown[]>> & {
  task?: unknown[];
  event?: { name: GardenerEventName; data: Record<string, unknown> }[];
};
const eventNames = Object.keys(GARDENER_EVENT_TYPES) as GardenerEventName[];

// Fields an event keeps in TypeScript that its Python model never had. The Python binding test declares the same list
// and holds the two together, so a field cannot be added to the TypeScript event without being named there.
const TYPESCRIPT_ONLY_FIELDS: Partial<Record<GardenerEventName, readonly string[]>> = { ShardPublished: ["stale_count"] };

// An event's cases name the event and carry its Python fields; the severity that replaces the Python log level
// is added here, and left out of the kept value, so the Python model's own dump is what is compared. The fields
// only TypeScript has are left out of it too.
function answerEvents(cases: NonNullable<typeof stdin.event>) {
  return cases.map(({ name, data }) => {
    const parsed = GARDENER_EVENT_DATA_SCHEMAS[name].safeParse({ severity: "info", ...data });
    if (!parsed.success) return { accepted: false };
    const { severity: _severity, ...kept } = parsed.data as Record<string, unknown>;
    for (const only of TYPESCRIPT_ONLY_FIELDS[name] ?? []) delete kept[only];
    return { accepted: true, value: kept };
  });
}

process.stdout.write(`${JSON.stringify({
  schemas: {
    CollectionPruneRow: z.toJSONSchema(CollectionPruneRowSchema, { io: "input" }),
    CorpusSquashCheckpoint: z.toJSONSchema(CorpusSquashCheckpointSchema, { io: "input" }),
    PublicationReceipt: z.toJSONSchema(PublicationReceiptSchema, { io: "input" }),
  },
  results: {
    ...Object.fromEntries((Object.keys(answered) as Family[]).map(family => [family, answer(family, stdin[family] ?? [])])),
    task: answerTasks(stdin.task ?? []),
    event: answerEvents(stdin.event ?? []),
  },
  versions: {
    row: COLLECTION_PRUNE_ROW_VERSION, checkpoint: CORPUS_SQUASH_CHECKPOINT_VERSION, receipt: PUBLICATION_RECEIPT_VERSION,
  },
  constants: {
    DEFAULT_MAX_DOWNLOADED_MB, GITHUB_RERUN_DAYS, JANUARY_DAYS, DEFAULT_MARK_LOOKBACK_DAYS, DEFAULT_DAY_LOOKBACK_PERIODS,
    DEFAULT_MONTH_LOOKBACK_PERIODS, DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS,
  },
  vocabularies: {
    GardenerFault: GardenerFaultSchema.options, RecoveryNote: RecoveryNoteSchema.options, StopReason: StopReasonSchema.options,
    ShardLanding: ShardLandingSchema.options, ShardStop: ShardStopSchema.options, TaskOutcome: TaskOutcomeSchema.options,
    CompactionStep: CompactionStepSchema.options, StartReason: StartReasonSchema.options, LedgerFault: LedgerFaultSchema.options,
    TaskKind: TaskKindSchema.options, TaskLifecycleStatus: TaskLifecycleStatusSchema.options,
    PrunableCollection: PrunableCollectionSchema.options,
  },
  stopFor: Object.fromEntries(GardenerFaultSchema.options.map(fault => [fault, stopFor(fault)])),
  events: {
    types: GARDENER_EVENT_TYPES,
    fields: Object.fromEntries(eventNames.map(name => [name, Object.keys(GARDENER_EVENT_DATA_SCHEMAS[name].shape)])),
    typescriptOnly: TYPESCRIPT_ONLY_FIELDS,
    nested: { PeriodsTaken: Object.keys(PeriodsTakenSchema.shape), StepChoice: Object.keys(StepChoiceSchema.shape) },
  },
})}\n`);
