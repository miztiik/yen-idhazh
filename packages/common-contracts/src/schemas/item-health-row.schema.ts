/** What a saved work item's health row contains, including its ledger invariants. */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, DigestItemIdSchema, FiniteSchema, JobNameSchema,
  RunIdSchema, SchemaVersionSchema, Sha256Schema, SlugSchema, STORED_ITEMS_NULLABLE_KEY, TimestampSchema,
  reject,
} from "./primitives";
import { ItemHealthFailureCodeSchema } from "./item-health-failure.schema";

export const ITEM_HEALTH_ROW_VERSION = "2026-12-27";

const changelog = [
  { version: "2026-12-27", change: "Add section_ids and tags; drop the columns no surface reads or another ledger answers.", why: "Each article row says where it was filed; older files read with those cells discarded." },
  { version: "2026-12-08", change: "Allow an unknown source vertical for selected digest work.", why: "New work has feed identity but no feed label; historical values still read." },
  { version: "2026-12-05", change: "Add the source-neutral summary_too_short failure code.", why: "Older rows and their failure codes remain readable." },
  { version: "2026-12-03", change: "Record extraction's observed source form instead of the feed label.", why: "A planned or unread page cannot establish its form." },
  { version: "2026-11-28", change: "Earlier changes are in this contract's git history.", why: "Git is the archive for older shape changes." },
];

export const ItemHealthStageSchema = z.enum(["plan", "fetch", "extract", "summarize", "publish"]);
export const ItemHealthOutcomeSchema = z.enum(["ok", "failed"]);
export const ItemHealthElementClassSchema = z.enum(["chartable", "narrative", "unclassified"]);
export const ItemHealthTimeSourceSchema = z.enum(["feed", "first_seen", "unknown"]);
export const ItemHealthCallKindSchema = z.enum([
  "summarize", "visual_plan", "label", "summarize_and_plan",
]);
export const ItemHealthVisualTypeSchema = z.enum([
  "bar", "dot", "line", "area", "scatter", "bubble", "slope", "stacked_bar",
  "pie", "histogram", "timeline", "table", "flow", "comparison", "callout",
  "quotecard", "whowhat", "keyfacts",
]);

const TokenSchema = z.string().min(1).max(64).regex(/^[a-z0-9][a-z0-9_.+-]*$/);
const OneLineSchema = z.string().min(1).max(200).regex(/^[ -~]+$/);
export const ItemHealthDetailSchema = z.string().min(1).max(2000).regex(/^[ -~]+$/);
const NullableCount = CountSchema.nullable().default(null);
const NullablePositiveCount = CountSchema.positive().nullable().default(null);
const NullableInt = z.int().nullable().default(null);
const NullableFinite = FiniteSchema.nullable().default(null);
const NullableSlug = SlugSchema.nullable().default(null);
const NullableToken = TokenSchema.nullable().default(null);
const NullableTimestamp = TimestampSchema.nullable().default(null);
const NullableVisualType = ItemHealthVisualTypeSchema.nullable().default(null);
// Null means no worker labelled the article; an empty list means it was labelled and earned none.
const NullableLabels = z.array(SlugSchema)
  .refine(labels => new Set(labels).size === labels.length, "names each label once")
  .meta({ [STORED_ITEMS_NULLABLE_KEY]: true })
  .nullable().default(null);

const failureStages: Record<string, readonly string[]> = {
  not_attempted: ["plan"],
  robots_denied: ["fetch"],
  robots_unreachable: ["fetch"],
  blocked_address: ["fetch"],
  http_client_error: ["fetch"],
  http_rate_limited: ["fetch"],
  http_server_error: ["fetch"],
  network_error: ["fetch"],
  no_text: ["extract"],
  no_title: ["extract"],
  too_short: ["extract", "publish"],
  not_prose: ["extract", "publish"],
  boilerplate: ["extract", "publish"],
  contaminated: ["extract", "publish"],
  paywalled: ["extract"],
  unsupported_form: ["extract"],
  model_unreachable: ["summarize"],
  model_refused: ["summarize"],
  model_timed_out: ["summarize"],
  context_exceeded: ["summarize"],
  output_truncated: ["summarize"],
  labels_truncated: ["summarize"],
  bad_shape: ["summarize"],
  summary_too_short: ["summarize"],
  length_out_of_range: ["summarize"],
  copied_source: ["summarize"],
  leaked_address: ["summarize"],
  shard_out_of_time: ["summarize"],
  unknown: ["plan", "fetch", "extract", "summarize", "publish"],
};

// Cells older files hold that this row no longer names; they are discarded on read.
export const ITEM_HEALTH_DROPPED_CELLS = [
  "runner_name", "cgroup_peak_bytes", "max_output_tokens",
  "vertical", "canonical_url", "http_status", "source_chars", "source_form",
  "fetch_ms", "extract_ms", "fetch_connect_ms", "fetch_ttfb_ms", "robots_ms", "retry_count", "retry_total_ms",
  "authority_score", "tier_score", "feed_weight", "feed_reliability", "recency_bonus", "lens_bonus",
  "watchlist_bonus", "carriage_step", "carried_by", "watchlist_hit", "on_front_page",
  "slot_id", "kv_tokens_at_start", "prefix_shared_with_previous", "recovered", "label_budget_tokens",
  "run_visual_decision", "model_wait_ms", "visual_plan_ms_is_estimate", "visual_plan_tokens_written",
  "label_cache_pct", "summary_cache_pct", "label_prefill_tokens_per_s", "label_decode_tokens_per_s",
  "summary_prefill_tokens_per_s", "summary_decode_tokens_per_s",
  "label_prefill_ms", "label_decode_ms", "label_output_tokens",
  "summary_prefill_ms", "summary_decode_ms", "summary_output_tokens",
  "stance_gate_open", "raw_stance_on_change", "raw_stance_on_economic_power", "raw_stance_on_state_power",
  "raw_stance_on_borders", "raw_stance_on_personal_sphere", "failed_field", "weights_pinned",
  "span_integrity", "elements_found", "element_class", "visual_id",
  "cpu_model", "cpu_busy_pct", "cpu_busy_max", "cpu_busy_min", "cpu_steal_pct", "load_1m",
  "llama_rss_bytes", "llama_rss_anon_bytes", "llama_rss_peak_bytes", "llama_major_faults",
  "python_rss_bytes", "python_rss_anon_bytes",
  "os_mem_available_bytes", "os_mem_total_bytes", "os_mem_cached_bytes", "os_mem_available_min_bytes",
] as const;
const renamedCells = { job: "machine_job", shard: "machine_shard" } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readItemHealthRow(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const migrated = Object.fromEntries(
    Object.entries(value).filter(([key]) => !(ITEM_HEALTH_DROPPED_CELLS as readonly string[]).includes(key)),
  );
  for (const [retired, current] of Object.entries(renamedCells)) {
    if (Object.hasOwn(migrated, retired)) {
      if (!Object.hasOwn(migrated, current)) migrated[current] = migrated[retired];
      delete migrated[retired];
    }
  }
  return migrated;
}

function validateCallTotals(
  row: {
    model_calls: number | null;
    label_kind: z.infer<typeof ItemHealthCallKindSchema> | null;
    summary_kind: z.infer<typeof ItemHealthCallKindSchema> | null;
    label_input_tokens: number | null; label_cached_tokens: number | null;
    summary_input_tokens: number | null; summary_cached_tokens: number | null;
    input_tokens: number | null; cached_tokens: number | null;
  },
  ctx: z.RefinementCtx,
): void {
  const slots = [
    { name: "label", kind: row.label_kind, cached: row.label_cached_tokens, input: row.label_input_tokens },
    { name: "summary", kind: row.summary_kind, cached: row.summary_cached_tokens, input: row.summary_input_tokens },
  ];
  const recorded = slots.filter(slot => slot.kind !== null || slot.input !== null || slot.cached !== null);
  for (const slot of recorded) {
    if (slot.kind === null || slot.input === null || slot.cached === null) {
      reject(ctx, `the ${slot.name} call is recorded whole or not at all`, [`${slot.name}_kind`]);
    }
    if (slot.cached !== null && slot.input !== null && slot.cached > slot.input) {
      reject(ctx, `${slot.name}_cached_tokens cannot exceed ${slot.name}_input_tokens`, [`${slot.name}_cached_tokens`]);
    }
  }
  if (recorded.length === 0) {
    if (row.model_calls !== null) reject(ctx, "model_calls is recorded only beside the calls it counts", ["model_calls"]);
    return;
  }
  if (row.model_calls !== recorded.length) {
    reject(ctx, "model_calls must equal the number of recorded calls", ["model_calls"]);
  }
  const totals = [
    ["input_tokens", row.input_tokens, [row.label_input_tokens, row.summary_input_tokens]],
    ["cached_tokens", row.cached_tokens, [row.label_cached_tokens, row.summary_cached_tokens]],
  ] as const;
  for (const [name, total, parts] of totals) {
    const expected = parts.reduce<number>((sum, value, index) => (
      slots[index]!.kind === null ? sum : sum + (value ?? 0)
    ), 0);
    if (total !== expected) reject(ctx, `${name} must equal the sum over the recorded calls`, [name]);
  }
}

export const ItemHealthRowSchema = z.preprocess(
  readItemHealthRow,
  z.strictObject({
    version: SchemaVersionSchema.default(ITEM_HEALTH_ROW_VERSION),
    date: DateStampSchema,
    run_id: RunIdSchema,
    item_id: DigestItemIdSchema,
    url_key: Sha256Schema,
    source_id: SlugSchema,
    stage: ItemHealthStageSchema,
    outcome: ItemHealthOutcomeSchema,
    code: ItemHealthFailureCodeSchema.nullable().default(null),
    source_words: NullableCount,
    summary_words: NullableCount,
    detail: ItemHealthDetailSchema.nullable().default(null),
    summarize_ms: NullableCount,
    prefill_ms: NullableCount,
    decode_ms: NullableCount,
    input_tokens: NullableCount,
    output_tokens: NullableCount,
    cached_tokens: NullableCount,
    source_words_before_cap: NullableCount,
    machine_shard: NullableCount,
    machine_job: z.union([z.enum([
      "plan", "work", "assemble", "visuals", "runtime", "decide", "migrate",
      "run-tasks", "history", "save_council_results", "collect", "operator",
    ]), JobNameSchema]).nullable().default(null),
    machine_pipeline_name: JobNameSchema.nullable().default(null),
    machine_task_name: JobNameSchema.nullable().default(null),
    model_calls: NullablePositiveCount,
    label_kind: ItemHealthCallKindSchema.nullable().default(null),
    label_input_tokens: NullableCount,
    label_cached_tokens: NullableCount,
    summary_kind: ItemHealthCallKindSchema.nullable().default(null),
    summary_input_tokens: NullableCount,
    summary_cached_tokens: NullableCount,
    truncation_cap_tokens: NullablePositiveCount,
    selection_score: NullableFinite,
    tier: z.int().positive().nullable().default(null),
    published_at: NullableTimestamp,
    time_source: ItemHealthTimeSourceSchema.nullable().default(null),
    item_started_at: NullableTimestamp,
    item_ended_at: NullableTimestamp,
    item_index: NullableCount,
    shard_item_count: NullableCount,
    queue_wait_ms: NullableCount,
    label_ms: NullableCount,
    summary_ms: NullableCount,
    visual_plan_ms: NullableCount,
    faithfulness_ms: NullableCount,
    item_total_ms: NullableCount,
    stage_gap_ms: NullableInt,
    label_finish_reason: NullableToken,
    summary_finish_reason: NullableToken,
    model_id: NullableToken,
    model_quantisation: NullableToken,
    n_ctx_configured: NullablePositiveCount,
    n_parallel: NullablePositiveCount,
    n_threads: NullablePositiveCount,
    n_batch: NullablePositiveCount,
    summary_budget_tokens: NullablePositiveCount,
    temperature: FiniteSchema.nonnegative().nullable().default(null),
    failed_rule: OneLineSchema.nullable().default(null),
    os_swap_free_bytes: NullableCount,
    os_swap_total_bytes: NullableCount,
    planned_type: NullableVisualType,
    rendered_type: NullableVisualType,
    downgrade_depth: NullableCount,
    marks: NullablePositiveCount,
    analyze_ms: NullableCount,
    section_ids: NullableLabels,
    tags: NullableLabels,
    article_kind: NullableSlug,
    sentiment: NullableSlug,
    stance_on_change: NullableSlug,
    stance_on_economic_power: NullableSlug,
    stance_on_state_power: NullableSlug,
    stance_on_borders: NullableSlug,
    stance_on_personal_sphere: NullableSlug,
  }).superRefine((row, ctx) => {
    if (row.outcome === "ok") {
      if (row.code !== null && !["too_short", "not_prose", "boilerplate", "contaminated"].includes(row.code)) {
        reject(ctx, "an ok item-health row carries only a recorded extract signal", ["code"]);
      }
      if (row.detail !== null) reject(ctx, "an ok item-health row carries no detail", ["detail"]);
    } else if (row.code === null) {
      reject(ctx, "a failed item-health row must carry a failure code", ["code"]);
    }
    if (row.code !== null && !failureStages[row.code]!.includes(row.stage)) {
      reject(ctx, "failure code does not belong to item stage", ["code"]);
    }
    if (row.code === "unknown" && row.detail === null) {
      reject(ctx, "unknown item-health failure must carry detail", ["detail"]);
    }

    if ((row.machine_pipeline_name === null) !== (row.machine_task_name === null)) {
      reject(ctx, "machine_pipeline and machine_task must be present together", ["machine_pipeline_name"]);
    }
    if (row.machine_task_name !== null && row.machine_shard === null) {
      reject(ctx, "generic machine identity requires machine_shard", ["machine_shard"]);
    }
    if (
      row.machine_task_name !== null
      && row.machine_job !== null
      && row.machine_job !== row.machine_task_name
    ) reject(ctx, "machine_job must be absent or match machine_task_name", ["machine_job"]);
    if (row.machine_job !== null && row.machine_shard === null) {
      reject(ctx, "a machine_job on an item-health row names a machine_shard as well", ["machine_shard"]);
    }

    validateCallTotals(row, ctx);
    if (row.planned_type === null) {
      if (row.rendered_type !== null || row.downgrade_depth !== null || row.marks !== null) {
        reject(ctx, "visual outcome measurements require a planned_type", ["planned_type"]);
      }
    } else {
      if (row.downgrade_depth === null) {
        reject(ctx, "a measured visual request records its downgrade_depth", ["downgrade_depth"]);
      } else if (row.rendered_type === null) {
        if (row.marks !== null) reject(ctx, "only a rendered visual records delivered marks", ["marks"]);
      } else {
        if (row.marks === null) reject(ctx, "a rendered type records its delivered marks", ["marks"]);
        if ((row.planned_type === row.rendered_type) !== (row.downgrade_depth === 0)) {
          reject(ctx, "a rendered replacement changes type and has positive downgrade_depth", ["downgrade_depth"]);
        }
      }
    }
  }),
).meta({
  version: ITEM_HEALTH_ROW_VERSION,
  changelog,
  readCompatibility: "historical versions remain readable; named retired cells are discarded; absent section_ids and tags read as null; legacy job and shard headings migrate to machine_job and machine_shard with current fields taking precedence; historical call slots remain valid; rows retain their recorded values",
});

export type ItemHealthRow = z.infer<typeof ItemHealthRowSchema>;
export const ItemHealthRowContract = {
  schema: ItemHealthRowSchema, schemaVersion: ITEM_HEALTH_ROW_VERSION,
} as const;
