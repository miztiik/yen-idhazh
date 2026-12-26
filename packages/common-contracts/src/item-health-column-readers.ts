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
    "item_total_ms", "fetch_ms", "extract_ms", "analyze_ms", "summarize_ms", "label_kind", "label_ms",
    "summary_ms", "visual_plan_ms", "visual_plan_ms_is_estimate", "faithfulness_ms", "stage_gap_ms",
    "run_id", "item_id", "source_id", "machine_shard", "item_index", "shard_item_count",
    "item_started_at", "item_ended_at", "queue_wait_ms", "robots_ms", "published_at", "time_source",
    "source_words",
  ],
  "frontend/src/lib/console/queries/model.ts": [
    "prefill_ms", "input_tokens", "cached_tokens", "decode_ms", "output_tokens", "model_id",
    "label_input_tokens", "label_cached_tokens", "summary_finish_reason", "label_finish_reason",
    "url_key", "source_words_before_cap", "summary_words",
  ],
  "frontend/src/lib/console/queries/machine.ts": [
    "cpu_model", "machine_job", "machine_pipeline_name", "machine_task_name", "os_mem_total_bytes",
    "os_mem_available_min_bytes", "os_mem_available_bytes", "llama_rss_bytes", "python_rss_bytes",
    "llama_rss_anon_bytes", "python_rss_anon_bytes", "os_swap_total_bytes", "os_swap_free_bytes",
    "summary_input_tokens", "n_ctx_configured", "n_parallel", "truncation_cap_tokens", "cpu_busy_pct",
    "summary_kind", "summary_cached_tokens",
  ],
  "frontend/src/lib/console/queries/voices.ts": [
    "http_status", "source_form", "tier", "fetch_connect_ms", "fetch_ttfb_ms", "retry_total_ms",
    "retry_count", "selection_score", "authority_score", "tier_score", "feed_weight",
    "feed_reliability", "recency_bonus", "lens_bonus", "watchlist_bonus", "carriage_step",
  ],
  "frontend/src/lib/data/token-deviation-query.ts": [
    "n_threads", "n_batch", "model_quantisation", "temperature", "summary_budget_tokens",
  ],
  "frontend/src/lib/console/model/work.ts": ["version"],
  "frontend/src/lib/server/payload.ts": ["detail"],
  "backend/utilities/pipeline_artifact_analyzer.py": [
    "summary_decode_ms", "summary_output_tokens", "visual_plan_tokens_written",
  ],
  "services/digest-worker/src/read-digest-visual-history.ts": [
    "planned_type", "rendered_type", "downgrade_depth", "marks",
  ],
} as const satisfies Readonly<Record<string, readonly Column[]>>;

/**
 * Columns nothing reads, under the question each group would answer if a surface drew it.
 * The list shrinks freely and grows only on purpose: a new column with no reader has to be
 * typed in here, where a reviewer sees it.
 */
export const UNREAD_ITEM_HEALTH_COLUMNS = {
  "Watchlist catches retained without their day-count view": ["watchlist_hit", "on_front_page"],
  "Processor-steal, paging and peak-memory readings retained without Hardware views": [
    "cpu_steal_pct", "llama_major_faults", "llama_rss_peak_bytes", "os_mem_cached_bytes",
    "weights_pinned",
  ],
  "which extraction classes, spans and facts the removed diagnostic compared": [
    "element_class", "span_integrity", "elements_found",
  ],
  "what the ranker was thinking when it chose this item": ["carried_by"],
  "what arrived from the source, as opposed to what was made of it": ["canonical_url", "source_chars"],
  "how a call ended, and how much of its prompt the server already held": [
    "recovered", "slot_id", "kv_tokens_at_start", "prefix_shared_with_previous", "label_cache_pct",
    "label_prefill_tokens_per_s", "summary_cache_pct", "summary_prefill_tokens_per_s",
  ],
  "how processor load explains a slow item": ["cpu_busy_max", "cpu_busy_min", "load_1m"],
  "which rule refused a reply, and on which field": ["failed_field"],
  "which visual decision this item-health row identifies for human review": ["visual_id"],
  "which desk the article was filed under on the day the item ran": ["vertical"],
  "what output budget the retired first call ran under, and who asked for a chart": [
    "label_budget_tokens", "run_visual_decision",
  ],
  "how many model calls an item made, and how long it waited on the server": [
    "model_calls", "model_wait_ms",
  ],
  // backend/utilities/pipeline_artifact_analyzer.py reads the first four of these by a name it
  // builds from the call slot, which a search for the column's own name does not find.
  "how long and how fast each call read and wrote": [
    "label_prefill_ms", "label_decode_ms", "label_output_tokens", "summary_prefill_ms",
    "label_decode_tokens_per_s", "summary_decode_tokens_per_s",
  ],
  "what Turn 1 classified and how the stance filter gated it, queried in Data Explorer": [
    "article_kind", "sentiment", "stance_gate_open", "stance_on_change", "stance_on_economic_power",
    "stance_on_state_power", "stance_on_borders", "stance_on_personal_sphere", "raw_stance_on_change",
    "raw_stance_on_economic_power", "raw_stance_on_state_power", "raw_stance_on_borders",
    "raw_stance_on_personal_sphere",
  ],
} as const satisfies Readonly<Record<string, readonly Column[]>>;
