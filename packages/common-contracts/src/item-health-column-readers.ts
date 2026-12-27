/** Which surface reads each item-health column, and which columns does no surface read yet? */
import type { ItemHealthRow } from "./schemas/item-health-row.schema";

type Column = keyof ItemHealthRow;

/**
 * A reader is where the value becomes an answer, not where it is written or carried past.
 * One reader per column: the one that would notice first if the column stopped arriving.
 * When several panel queries declare a column, the first of shared, pipelines, model,
 * machine and voices owns it. A listed reader can still discard the value; only the
 * browser check sees what is drawn.
 */
export const ITEM_HEALTH_COLUMN_READERS = {
  "frontend/src/lib/console/queries/shared.ts": ["date", "stage", "outcome", "code", "failed_rule"],
  "frontend/src/lib/console/queries/pipelines.ts": [
    "item_total_ms", "analyze_ms", "summarize_ms", "label_kind", "label_ms",
    "summary_ms", "visual_plan_ms", "faithfulness_ms", "stage_gap_ms",
    "run_id", "item_id", "source_id", "machine_shard", "item_index", "shard_item_count",
    "item_started_at", "item_ended_at", "queue_wait_ms", "published_at", "time_source",
    "source_words",
  ],
  "frontend/src/lib/console/queries/model.ts": [
    "prefill_ms", "input_tokens", "cached_tokens", "decode_ms", "output_tokens", "model_id",
    "label_input_tokens", "label_cached_tokens", "summary_finish_reason", "label_finish_reason",
    "url_key", "source_words_before_cap", "summary_words",
  ],
  "frontend/src/lib/console/queries/machine.ts": [
    "summary_input_tokens", "n_ctx_configured", "n_parallel", "truncation_cap_tokens",
    "summary_kind", "summary_cached_tokens",
  ],
  "frontend/src/lib/console/queries/voices.ts": [
    "tier", "article_kind", "sentiment", "stance_on_change", "stance_on_economic_power",
    "stance_on_state_power", "stance_on_borders", "stance_on_personal_sphere",
  ],
  "frontend/src/lib/data/token-deviation-query.ts": [
    "n_threads", "n_batch", "model_quantisation", "temperature", "summary_budget_tokens",
  ],
  "frontend/src/lib/console/model/work.ts": ["version"],
  "frontend/src/lib/server/payload.ts": ["detail"],
  "services/digest-worker/src/read-digest-visual-history.ts": [
    "planned_type", "rendered_type", "downgrade_depth", "marks",
  ],
  "backend/digest-publication/src/console-band-candidates.ts": [
    "os_swap_total_bytes", "os_swap_free_bytes",
  ],
} as const satisfies Readonly<Record<string, readonly Column[]>>;

/**
 * Columns nothing reads, under the question each group would answer if a surface drew it.
 * The list shrinks freely and grows only on purpose: a new column with no reader has to be
 * typed in here, where a reviewer sees it.
 */
export const UNREAD_ITEM_HEALTH_COLUMNS = {
  "which sections and tags each day's articles earned": ["section_ids", "tags"],
  "which worker job and task wrote each article row": [
    "machine_job", "machine_pipeline_name", "machine_task_name",
  ],
  "what the ranker was thinking when it chose this item": ["selection_score"],
  "how many model calls an item made": ["model_calls"],
} as const satisfies Readonly<Record<string, readonly Column[]>>;
