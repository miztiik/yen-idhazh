/** Which accept and refuse answers, JSON Schemas and vocabularies do the Gardener's TypeScript contracts give the Python binding tests? */
import { z } from "zod";
import {
  COLLECTION_PRUNE_ROW_VERSION, CORPUS_SQUASH_CHECKPOINT_VERSION, CollectionPruneRowSchema,
  CorpusSquashCheckpointSchema, DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS, DEFAULT_MARK_LOOKBACK_DAYS,
  DEFAULT_MAX_DOWNLOADED_MB, DEFAULT_MAX_SHARD_MINUTES, GITHUB_RERUN_DAYS, GardenerConfigSchema, GardenerFaultSchema,
  JANUARY_DAYS, LedgerFaultSchema, PUBLICATION_RECEIPT_VERSION, PrunableCollectionSchema, PublicationReceiptSchema,
  RecoveryNoteSchema, StopReasonSchema, TaskKindSchema, TaskLifecycleStatusSchema, TaskPolicySchema, WindowSchema, stopFor,
} from "../src/index";

const answered = {
  config: GardenerConfigSchema, task: TaskPolicySchema, row: CollectionPruneRowSchema,
  checkpoint: CorpusSquashCheckpointSchema, receipt: PublicationReceiptSchema, window: WindowSchema,
} as const;
type Family = keyof typeof answered;

// Each family's cases arrive as JSON on stdin; each answer is whether the schema accepted it and the value it kept.
function answer(family: Family, cases: unknown[]) {
  return cases.map(value => {
    const parsed = answered[family].safeParse(value);
    return parsed.success ? { accepted: true, value: parsed.data } : { accepted: false };
  });
}

const stdin = await Bun.stdin.json() as Partial<Record<Family, unknown[]>>;

process.stdout.write(`${JSON.stringify({
  schemas: {
    CollectionPruneRow: z.toJSONSchema(CollectionPruneRowSchema, { io: "input" }),
    CorpusSquashCheckpoint: z.toJSONSchema(CorpusSquashCheckpointSchema, { io: "input" }),
    PublicationReceipt: z.toJSONSchema(PublicationReceiptSchema, { io: "input" }),
  },
  results: Object.fromEntries((Object.keys(answered) as Family[]).map(family => [family, answer(family, stdin[family] ?? [])])),
  versions: {
    row: COLLECTION_PRUNE_ROW_VERSION, checkpoint: CORPUS_SQUASH_CHECKPOINT_VERSION, receipt: PUBLICATION_RECEIPT_VERSION,
  },
  constants: {
    DEFAULT_MAX_DOWNLOADED_MB, GITHUB_RERUN_DAYS, JANUARY_DAYS, DEFAULT_MARK_LOOKBACK_DAYS,
    DEFAULT_GITHUB_REQUEST_TIMEOUT_SECONDS, DEFAULT_MAX_SHARD_MINUTES,
  },
  vocabularies: {
    GardenerFault: GardenerFaultSchema.options, RecoveryNote: RecoveryNoteSchema.options, StopReason: StopReasonSchema.options,
    LedgerFault: LedgerFaultSchema.options, TaskKind: TaskKindSchema.options,
    TaskLifecycleStatus: TaskLifecycleStatusSchema.options, PrunableCollection: PrunableCollectionSchema.options,
  },
  stopFor: Object.fromEntries(GardenerFaultSchema.options.map(fault => [fault, stopFor(fault)])),
})}\n`);
