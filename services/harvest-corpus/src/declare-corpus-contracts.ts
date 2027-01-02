/** Which corpus storage shapes and private operator-only API controls does the harvester accept? */
import { z } from "zod";
import {
  AccountingDaySchema, CORPUS_VERSION, CorpusFaultReasonSchema, CountSchema, PositiveCountSchema,
  RecordedInstantSchema, Sha256Schema as SharedSha256Schema, corpusAgeCells,
} from "@idhazh/common-contracts";
import type { CorpusFaultReason } from "@idhazh/common-contracts";
import { CorpusTextSchema } from "@idhazh/common-contracts/schemas/rolling-corpus-row";
import { ApiHostStartupSchema, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";

// The stamp lives in common-contracts; corpus callers keep importing it beside these contracts.
export { CORPUS_VERSION };
export const CORPUS_SEAL_VERSION = "2027-01-01";
export const CORPUS_JOB = "harvest-corpus";
export const CORPUS_PUSH_RETRY_PATH = "config/push-retry.json";
const metadata = {
  version: CORPUS_VERSION,
  readCompatibility: "initial_format; preserve historical files; incompatible changes require a read-side migration",
  changelog: [{
    version: CORPUS_VERSION,
    change: "Declare clean article snapshots and private preparation evidence.",
    why: "The harvester and publisher share verified source-free storage contracts.",
  }],
};
const MonthSchema = z.string().regex(/^\d{4}-\d{2}$/)
  .refine(value => AccountingDaySchema.safeParse(`${value}-01`).success, "Invalid UTC month");
const PercentSchema = z.int().min(0).max(100);
// JavaScript's $ can match before a final newline; native identity grammars cannot.
const Sha256Schema = SharedSha256Schema.length(64);
const GitShaSchema = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
  .refine(value => value === value.trim(), "Git revision must match exactly");

export class CorpusFault extends Error {
  readonly code: CorpusFaultReason;
  constructor(code: CorpusFaultReason) {
    super("Corpus operation refused");
    this.name = "CorpusFault";
    this.code = CorpusFaultReasonSchema.parse(code);
  }
}

export const CorpusRowSchema = z.strictObject({
  version: z.literal(CORPUS_VERSION),
  url_key: Sha256Schema,
  captured_at: RecordedInstantSchema,
  text: CorpusTextSchema,
  truncated: z.boolean(),
}).meta(metadata);
export type CorpusRow = z.infer<typeof CorpusRowSchema>;

export const CorpusSnapshotSchema = z.strictObject({
  version: z.literal(CORPUS_VERSION),
  rows: CountSchema,
  parts: z.array(z.strictObject({
    sha256: Sha256Schema, rows: PositiveCountSchema, bytes: PositiveCountSchema,
  })),
  rotation_month: MonthSchema.nullable(),
  month_capacity_rows: PositiveCountSchema.nullable(),
  month_refresh_percent: PercentSchema.nullable(),
  opening_rows_remaining: CountSchema,
  evicted_keys_this_month: z.array(Sha256Schema),
}).superRefine((value, ctx) => {
  const invalid = (message: string) => ctx.addIssue({ code: "custom", message });
  if (value.parts.reduce((sum, part) => sum + part.rows, 0) !== value.rows) invalid("Part row counts must equal snapshot rows");
  if (new Set(value.parts.map(part => part.sha256)).size !== value.parts.length) invalid("Part digests must be distinct");
  if (new Set(value.evicted_keys_this_month).size !== value.evicted_keys_this_month.length) invalid("Evicted keys must be distinct");
  const policy = [value.rotation_month, value.month_capacity_rows, value.month_refresh_percent];
  if (policy.some(cell => cell === null) && policy.some(cell => cell !== null)) invalid("Month policy must be entirely known or absent");
  if (value.opening_rows_remaining > value.rows) invalid("Opening residents cannot exceed retained rows");
  if (value.rotation_month === null && (value.rows || value.opening_rows_remaining || value.evicted_keys_this_month.length)) {
    invalid("An uncheckpointed snapshot must be empty");
  }
  if (value.rows === 0 && value.rotation_month !== null) invalid("An empty snapshot must have no month policy");
  if (value.month_capacity_rows !== null && value.month_refresh_percent !== null) {
    const capacity = BigInt(value.month_capacity_rows);
    const evicted = BigInt(value.evicted_keys_this_month.length);
    const target = capacity * BigInt(value.month_refresh_percent) / 100n;
    if (evicted > target) invalid("Evicted keys cannot exceed the frozen monthly allowance");
    if (BigInt(value.opening_rows_remaining) + evicted > capacity) {
      invalid("Opening residents and evictions cannot exceed opening capacity");
    }
  }
}).meta(metadata);
export type CorpusSnapshot = z.infer<typeof CorpusSnapshotSchema>;

export const CorpusObservationSchema = z.strictObject({
  version: z.literal(CORPUS_VERSION),
  run_id: z.string().min(1),
  attempt: PositiveCountSchema,
  git_sha: GitShaSchema,
  digest_date: AccountingDaySchema,
  trigger: z.enum(["scheduled", "manual"]),
  observed_at_utc: RecordedInstantSchema,
  status: z.enum([
    "prepared", "unchanged", "no_eligible_articles", "no_older_articles",
    "monthly_limit_reached", "no_input", "corpus_changed", "failed", "applied",
  ]),
  input_coverage: z.enum(["read", "partial", "unknown", "not_read"]),
  fault_reason: CorpusFaultReasonSchema.nullable().default(null),
  rows_before: CountSchema.nullable().default(null),
  rows_after: CountSchema.nullable().default(null),
  new_rows: CountSchema.nullable().default(null),
  evicted_rows: CountSchema.nullable().default(null),
  newest_captured_at: RecordedInstantSchema.nullable().default(null),
  stored_bytes: CountSchema.nullable().default(null),
  rotation_month: MonthSchema.nullable().default(null),
  capacity_rows: PositiveCountSchema.nullable().default(null),
  monthly_refresh_percent: PercentSchema.nullable().default(null),
  month_target_rows: CountSchema.nullable().default(null),
  month_replaced_after: CountSchema.nullable().default(null),
  observed_items: CountSchema.nullable().default(null),
  eligible_articles: CountSchema.nullable().default(null),
  invalid_items: CountSchema.nullable().default(null),
  fetch_failed_items: CountSchema.nullable().default(null),
  extract_failed_items: CountSchema.nullable().default(null),
  quality_rejected_items: CountSchema.nullable().default(null),
  truncated_candidates: CountSchema.nullable().default(null),
  ...corpusAgeCells,
}).superRefine((value, ctx) => {
  const invalid = (message: string) => ctx.addIssue({ code: "custom", message });
  const { rows_before: before, rows_after: after, new_rows: added, evicted_rows: evicted } = value;
  if (before !== null && after !== null && added !== null && evicted !== null && after !== before + added - evicted) {
    invalid("Verified row counts must balance");
  }
  if (value.month_replaced_after !== null && value.month_target_rows !== null && value.month_replaced_after > value.month_target_rows) {
    invalid("Monthly replacements cannot exceed the verified target");
  }
  if (value.truncated_candidates !== null && value.eligible_articles !== null && value.truncated_candidates > value.eligible_articles) {
    invalid("Truncated candidates must be eligible");
  }
}).meta(metadata);
export type CorpusObservation = z.infer<typeof CorpusObservationSchema>;

export const CorpusSealSchema = z.strictObject({
  version: z.literal(CORPUS_SEAL_VERSION),
  observation: CorpusObservationSchema,
  update: z.strictObject({
    writes: z.array(PrivatePathSchema),
    deletions: z.array(PrivatePathSchema),
  }).superRefine((value, ctx) => {
    const writes = new Set(value.writes), deletes = new Set(value.deletions);
    if (writes.size !== value.writes.length || deletes.size !== value.deletions.length) {
      ctx.addIssue({ code: "custom", message: "Part changes must be distinct" });
    }
    if ([...writes].some(key => deletes.has(key))) ctx.addIssue({ code: "custom", message: "Part changes must be disjoint" });
  }).nullable(),
}).superRefine((value, ctx) => {
  if ((value.update !== null) !== (value.observation.status === "prepared")) {
    ctx.addIssue({ code: "custom", message: "Only a prepared observation carries an update" });
  }
}).meta({
  version: CORPUS_SEAL_VERSION,
  readCompatibility: "Current invocation only; historical seals are not replayed.",
  changelog: [
    { version: CORPUS_SEAL_VERSION, change: "Carry the corpus age in the observation.", why: "The receipt stores it." },
    { version: "2026-12-30", change: "Name staged files instead of storing content digests." },
  ],
});
export type CorpusSeal = z.infer<typeof CorpusSealSchema>;

export const HarvestCorpusRequestSchema = z.strictObject({
  max_items: PositiveCountSchema.optional(),
  force_add: z.boolean().optional(),
}).meta({
  ...metadata, readCompatibility: "current_only; requests contain no source or writer controls",
});

export const CorpusStartupSchema = z.strictObject({
  ...ApiHostStartupSchema.shape,
  group: z.literal("corpus"),
  nonce: z.uuid(),
  config_path: PrivatePathSchema.optional(),
  logging: z.strictObject({
    level: z.enum(["DEBUG", "INFO", "WARNING", "ERROR"]),
  }).optional(),
  harvest: z.strictObject({
    run_id: z.string().min(1),
    attempt: PositiveCountSchema,
    git_sha: GitShaSchema,
    digest_date: AccountingDaySchema,
    trigger: z.enum(["scheduled", "manual"]),
    input_root: PrivatePathSchema.nullable(),
    snapshot_root: PrivatePathSchema,
    scratch_root: PrivatePathSchema,
  }),
  import_file: PrivatePathSchema.optional(),
  publication: z.strictObject({
    selection_path: PrivatePathSchema.optional(),
    dispatch_count: PositiveCountSchema.optional(),
    lease: z.uuid(),
  }).optional(),
}).superRefine((value, ctx) => {
  if (value.harvest.run_id !== value.run.run_id || value.harvest.attempt !== value.run.attempt) {
    ctx.addIssue({ code: "custom", message: "Harvest identity must match the shared listener run" });
  }
  if (value.import_file !== undefined && (value.harvest.trigger !== "manual"
    || !value.import_file.startsWith("backend/var/") || !value.import_file.endsWith(".jsonl")
    || value.harvest.input_root !== null || value.publication?.selection_path !== undefined
    || value.publication?.dispatch_count !== undefined)) {
    ctx.addIssue({ code: "custom", message: "Only a manual invocation may own one private JSONL import file" });
  }
  if (value.publication !== undefined && (value.harvest.input_root !== null
    || (value.import_file === undefined && (value.publication.selection_path === undefined
      || !value.publication.selection_path.startsWith("backend/var/") || value.publication.dispatch_count === undefined)))) {
    ctx.addIssue({ code: "custom", message: "Publication requires a private planner selection or operator import" });
  }
}).meta({
  ...metadata, readCompatibility: "current_only; private operator startup fixes one invocation",
});
export type CorpusStartup = z.infer<typeof CorpusStartupSchema>;
