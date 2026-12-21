/** What terminal health row does one selected item contribute to its day? */
import { ItemHealthRowSchema, ITEM_HEALTH_ROW_VERSION } from "@idhazh/common-contracts/schemas/item-health-row";
import { foldItemHealthDetail } from "@idhazh/common-contracts/fold-item-health-detail";
import { classifyCensusArticle } from "./classify-census-article";
import { flattenCensusCalls } from "./flatten-census-calls";
import type { DigestWorkerItem } from "./read-digest-worker-items";

type Extraction = {
  span_integrity: boolean;
  elements_found: number | null;
  element_class: "chartable" | "narrative" | "unclassified" | null;
};
const FINISHED_SIGNALS = new Set(["too_short", "not_prose", "boilerplate"]);
const AXES = [
  "change", "economic_power", "state_power", "borders", "personal_sphere",
] as const;

export function buildCensusRow(input: {
  item: DigestWorkerItem;
  date: string;
  runId: string;
  extraction: Extraction | null;
}) {
  const { item, date, runId, extraction } = input;
  if (item.health !== null) {
    return extraction === null ? item.health : ItemHealthRowSchema.parse({ ...item.health, ...extraction });
  }
  const common = {
    version: ITEM_HEALTH_ROW_VERSION,
    date, run_id: runId, item_id: item.selected.item_id, url_key: item.selected.url_key,
    canonical_url: item.selected.canonical_url, source_id: item.selected.feed_id, vertical: null,
    ...(extraction ?? {}),
  };
  const article = item.article;
  if (article === null) {
    return ItemHealthRowSchema.parse({ ...common, stage: "plan", outcome: "failed", code: "not_attempted" });
  }
  const source = {
    source_form: article.source_form,
    source_chars: article.text === null ? null : Array.from(article.text).length,
    source_words: article.status === "ok" ? article.word_count : article.word_count || null,
    source_words_before_cap: article.source_word_count,
    truncation_cap_tokens: article.truncated_at_tokens,
  };
  if (article.status !== "ok") {
    return ItemHealthRowSchema.parse({ ...common, ...source, ...classifyCensusArticle(article), outcome: "failed" });
  }
  const summary = item.summary;
  if (summary === null) {
    if (article.failure_code !== null && FINISHED_SIGNALS.has(article.failure_code)) {
      return ItemHealthRowSchema.parse({ ...common, ...source, stage: "publish", outcome: "ok", code: article.failure_code });
    }
    return ItemHealthRowSchema.parse({
      ...common, ...source, stage: "summarize", outcome: "failed", code: "unknown",
      detail: foldItemHealthDetail("summary payload missing"),
    });
  }
  const calls = flattenCensusCalls(summary.call_1, summary.call_2);
  const timings = {
    fetch_ms: summary.fetch_ms, extract_ms: summary.extract_ms, summarize_ms: summary.summarize_ms,
  };
  const returned = summary.call_1 !== null || summary.call_2 !== null;
  const totals = {
    prefill_ms: summary.prefill_ms, decode_ms: summary.decode_ms,
    input_tokens: summary.input_tokens, output_tokens: summary.output_tokens, cached_tokens: summary.cached_tokens,
  };
  if (summary.status !== "ok") {
    const code = summary.failure_code ?? "unknown";
    const detail = code === "summary_too_short" && summary.failure_detail !== null
      ? foldItemHealthDetail(summary.failure_detail)
      : code === "unknown" ? foldItemHealthDetail("summary failure was not typed") : null;
    return ItemHealthRowSchema.parse({
      ...common, ...source, ...timings, ...(returned ? totals : {}), ...calls,
      stage: "summarize", outcome: "failed", code, detail,
    });
  }
  const stances: Record<string, string | null> = {};
  for (const axis of AXES) {
    const key = `stance-on-${axis.replaceAll("_", "-")}`;
    stances[`stance_on_${axis}`] = summary.stances?.[key] ?? null;
    stances[`raw_stance_on_${axis}`] = summary.raw_stances?.[key] ?? null;
  }
  return ItemHealthRowSchema.parse({
    ...common, ...source, ...timings, ...totals, ...calls, ...stances,
    stage: "publish", outcome: "ok", code: article.failure_code,
    summary_words: summary.summary!.split(/[\t-\r\x1c-\x20\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/u).filter(Boolean).length,
    article_kind: summary.article_kind, sentiment: summary.sentiment, stance_gate_open: summary.stance_gate_open,
  });
}
