/** Compose the measured terminal health row for one selected digest item. */
import { createHash } from "node:crypto";
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { readDigestSelection } from "@idhazh/common-contracts";
import { foldItemHealthDetail } from "@idhazh/common-contracts/fold-item-health-detail";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import type { Article } from "@idhazh/common-contracts/schemas/article";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";
import { SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import type { Summary } from "@idhazh/common-contracts/schemas/summary";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import type { VisualDecision } from "@idhazh/common-contracts/schemas/visual-decision";
import { measureDigestVisualExtractionHealth } from "@idhazh/visuals";
import type { DigestVisualExtractionSettings } from "@idhazh/visuals";
import type { DigestItemCalls, DigestModelCallObservation } from "./measure-digest-model-calls";

type Selection = ReturnType<typeof readDigestSelection>;
type Call = NonNullable<Summary["call_1"]>;
const measurementFields = [
  "item_started_at", "item_ended_at", "item_total_ms", "queue_wait_ms",
  "fetch_ms", "extract_ms", "analyze_ms", "summarize_ms", "label_ms",
  "summary_ms", "visual_plan_ms", "visual_plan_ms_is_estimate",
  "faithfulness_ms", "model_wait_ms", "stage_gap_ms",
  "model_quantisation", "n_ctx_configured", "n_parallel", "n_threads", "n_batch", "weights_pinned",
  "summary_budget_tokens", "run_visual_decision", "temperature",
  "fetch_connect_ms", "fetch_ttfb_ms", "robots_ms", "retry_count", "retry_total_ms",
  "span_integrity", "elements_found", "element_class", "visual_plan_tokens_written",
  "label_finish_reason", "summary_finish_reason", "failed_field", "failed_rule",
  "label_cache_pct", "summary_cache_pct", "label_prefill_tokens_per_s",
  "label_decode_tokens_per_s", "summary_prefill_tokens_per_s", "summary_decode_tokens_per_s",
  "slot_id", "kv_tokens_at_start", "prefix_shared_with_previous", "recovered",
  "cpu_model", "cpu_busy_pct", "cpu_busy_max", "cpu_busy_min", "cpu_steal_pct", "load_1m",
  "llama_rss_bytes", "llama_rss_anon_bytes", "llama_rss_peak_bytes", "llama_major_faults",
  "python_rss_bytes", "python_rss_anon_bytes", "os_mem_available_bytes", "os_mem_total_bytes",
  "os_mem_cached_bytes", "os_swap_free_bytes", "os_swap_total_bytes", "os_mem_available_min_bytes",
] as const satisfies readonly (keyof ItemHealthRow)[];

export type DigestItemHealthMeasurements = Partial<Pick<ItemHealthRow, (typeof measurementFields)[number]>>;

export type DigestItemHealthInput = {
  selection: Selection;
  writer: WriterIdentity;
  article: Article;
  summary?: Summary;
  visual?: VisualDecision;
  evalRow?: EvalRow;
  measurements?: DigestItemHealthMeasurements;
  observedCalls?: Readonly<DigestItemCalls>;
  visualExtractionSettings?: DigestVisualExtractionSettings;
  /** A returned visual call not yet included in summary.call_1. */
  visualCall?: Call;
};

export function digestItemStartCells(selection: Selection, writer: WriterIdentity, article: Article) {
  const shardItems = selection.articles.filter(item => item.worker_assignment === writer.shard);
  const itemIndex = shardItems.findIndex(item => item.item_id === article.item_id);
  const selected = shardItems[itemIndex];
  if (
    selected === undefined || writer.run_id !== selection.run_id || writer.attempt !== selection.attempt
    || writer.pipeline_name !== "digest" || writer.task_name !== "work" || writer.job !== "work"
    || selected.url_key !== article.url_key || selected.canonical_url !== article.canonical_url
    || selected.feed_id !== article.source_id || selected.tier !== article.tier
  ) throw new Error("Digest health identity differs across selection, writer and article");
  const timeSource = {
    published_at: "feed", first_seen: "first_seen", unavailable: "unknown",
  } as const;
  return {
    date: selection.date, run_id: selection.run_id, item_id: article.item_id,
    url_key: article.url_key, canonical_url: article.canonical_url,
    vertical: "vertical" in article ? article.vertical : null, source_id: article.source_id,
    machine_job: writer.job, machine_pipeline_name: writer.pipeline_name,
    machine_task_name: writer.task_name, machine_shard: writer.shard,
    selection_score: selected.ratings.base_article_score + selection.rank_offset,
    tier: selected.tier, published_at: selected.timing_at?.replace(/\.\d+Z$/u, "Z") ?? null,
    time_source: timeSource[selected.timing_basis],
    item_index: itemIndex, shard_item_count: shardItems.length,
    source_form: article.source_form,
    source_chars: article.text === null ? null : Array.from(article.text).length,
    source_words: article.text === null ? null : article.word_count,
    source_words_before_cap: article.source_word_count,
    truncation_cap_tokens: article.truncated_at_tokens,
  };
}

function countWords(text: string): number {
  return text.split(/[\p{White_Space}\u001c-\u001f]+/u).filter(Boolean).length;
}

function measuredCall(cost: Call | null, observation: DigestModelCallObservation | undefined): Call | null {
  const reading = observation?.readings;
  // The saved Summary's numeric fallbacks are not observations.
  return reading == null || reading.prefillMs === null || reading.decodeMs === null || reading.inputTokens === null
    || reading.outputTokens === null || reading.cachedTokens === null ? null : cost;
}

function callCells(label: Call | null, summary: Call | null) {
  const calls = [label, summary].filter((call): call is Call => call !== null);
  const total = (key: "prefill_ms" | "decode_ms" | "input_tokens" | "output_tokens" | "cached_tokens") =>
    calls.length ? calls.reduce((sum, call) => sum + call[key], 0) : null;
  return {
    model_calls: calls.length || null,
    label_kind: label?.kind ?? null,
    label_prefill_ms: label?.prefill_ms ?? null,
    label_decode_ms: label?.decode_ms ?? null,
    label_input_tokens: label?.input_tokens ?? null,
    label_output_tokens: label?.output_tokens ?? null,
    label_cached_tokens: label?.cached_tokens ?? null,
    summary_kind: summary?.kind ?? null,
    summary_prefill_ms: summary?.prefill_ms ?? null,
    summary_decode_ms: summary?.decode_ms ?? null,
    summary_input_tokens: summary?.input_tokens ?? null,
    summary_output_tokens: summary?.output_tokens ?? null,
    summary_cached_tokens: summary?.cached_tokens ?? null,
    prefill_ms: total("prefill_ms"),
    decode_ms: total("decode_ms"),
    input_tokens: total("input_tokens"),
    output_tokens: total("output_tokens"),
    cached_tokens: total("cached_tokens"),
  };
}

export function buildDigestItemHealthRow(input: DigestItemHealthInput): ItemHealthRow {
  const { selection } = input;
  const writer = WriterIdentitySchema.parse(input.writer);
  const article = ArticleSchema.parse(input.article);
  const summary = input.summary === undefined ? undefined : SummarySchema.parse(input.summary);
  const visual = input.visual === undefined ? undefined : VisualDecisionSchema.parse(input.visual);
  const evaluation = input.evalRow === undefined ? undefined : EvalRowSchema.parse(input.evalRow);
  const item = digestItemStartCells(selection, writer, article);
  if (summary !== undefined && (summary.item_id !== article.item_id || summary.url_key !== article.url_key)) {
    throw new Error("Digest health summary identity differs from its article");
  }
  if (article.status !== "ok" && summary !== undefined) {
    throw new Error("A failed digest article cannot have a summary");
  }
  if (visual !== undefined && (
    summary?.status !== "ok" || visual.item_id !== article.item_id || visual.url_key !== article.url_key
    || visual.model_id !== summary.model_id
  )) throw new Error("Digest health visual differs from its successful summary");
  if (evaluation !== undefined && (
    summary?.status !== "ok" || evaluation.item_id !== article.item_id || evaluation.url_key !== article.url_key
    || evaluation.date !== selection.date || evaluation.run_id !== selection.run_id
    || evaluation.source_url !== article.canonical_url || evaluation.model_id !== summary.model_id
    || evaluation.output_digest !== summary.output_digest
  )) throw new Error("Digest health evaluation differs from its successful summary");
  if (input.visualCall !== undefined && (
    input.visualCall.kind !== "visual_plan" || summary?.status !== "ok" || summary.call_1 !== null
  )) throw new Error("Digest visual call requires an empty first summary call slot");

  const measured = Object.fromEntries(measurementFields.flatMap(key =>
    input.measurements?.[key] === undefined ? [] : [[key, input.measurements[key]]]
  ));
  const extractionHealth = article.text === null || input.visualExtractionSettings === undefined
    ? null
    : measureDigestVisualExtractionHealth({
      item_id: article.item_id,
      canonical_url: article.canonical_url,
      text: article.text,
      ...input.visualExtractionSettings,
    });
  const degraded = article.status === "ok"
    && (article.failure_code === "too_short" || article.failure_code === "not_prose"
      || article.failure_code === "boilerplate");
  let stage: ItemHealthRow["stage"];
  let outcome: ItemHealthRow["outcome"];
  let code: ItemHealthRow["code"] = null;
  let detail: string | null = null;
  if (article.status !== "ok") {
    stage = article.status === "extract_failed" ? "extract" : "fetch";
    outcome = "failed";
    code = article.failure_code ?? "unknown";
    detail = article.failure_detail === null ? null : foldItemHealthDetail(article.failure_detail);
  } else if (summary === undefined && degraded) {
    stage = "publish";
    outcome = "ok";
    code = article.failure_code;
  } else if (summary?.status !== "ok") {
    stage = "summarize";
    outcome = "failed";
    code = summary?.failure_code ?? "unknown";
    detail = foldItemHealthDetail(summary?.failure_detail ?? "Summary payload missing");
  } else {
    stage = evaluation === undefined ? "summarize" : "publish";
    outcome = "ok";
  }
  const visualId = visual === undefined ? null : createHash("sha256")
    .update(["visual-id-v1", visual.item_id, visual.url_key, visual.decided_at].join("\0"), "utf8")
    .digest("hex");
  const label = input.visualCall ?? summary?.call_1 ?? null;
  const summaryCall = summary?.call_2 ?? null;
  const costs = input.observedCalls === undefined ? callCells(label, summaryCall) : callCells(
    measuredCall(label, input.observedCalls.label), measuredCall(summaryCall, input.observedCalls.summary),
  );
  return ItemHealthRowSchema.parse({
    ...item,
    stage, outcome, code, detail,
    summary_words: summary?.summary == null ? null : countWords(summary.summary),
    model_id: summary?.model_id ?? null,
    article_kind: summary?.article_kind ?? null, sentiment: summary?.sentiment ?? null,
    stance_gate_open: summary?.stance_gate_open ?? null,
    stance_on_change: summary?.stances?.["stance-on-change"] ?? null,
    stance_on_economic_power: summary?.stances?.["stance-on-economic-power"] ?? null,
    stance_on_state_power: summary?.stances?.["stance-on-state-power"] ?? null,
    stance_on_borders: summary?.stances?.["stance-on-borders"] ?? null,
    stance_on_personal_sphere: summary?.stances?.["stance-on-personal-sphere"] ?? null,
    raw_stance_on_change: summary?.raw_stances?.["stance-on-change"] ?? null,
    raw_stance_on_economic_power: summary?.raw_stances?.["stance-on-economic-power"] ?? null,
    raw_stance_on_state_power: summary?.raw_stances?.["stance-on-state-power"] ?? null,
    raw_stance_on_borders: summary?.raw_stances?.["stance-on-borders"] ?? null,
    raw_stance_on_personal_sphere: summary?.raw_stances?.["stance-on-personal-sphere"] ?? null,
    ...costs,
    planned_type: visual?.planned_type ?? null, rendered_type: visual?.rendered_type ?? null,
    downgrade_depth: visual?.downgrade_depth ?? null, marks: visual?.marks ?? null,
    visual_id: visualId,
    ...measured,
    ...(extractionHealth ?? {}),
  });
}
