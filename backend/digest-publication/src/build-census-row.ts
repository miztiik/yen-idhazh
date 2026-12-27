/** What terminal health row does one selected item contribute to its day? */
import { ItemHealthRowSchema, ITEM_HEALTH_ROW_VERSION } from "@idhazh/common-contracts/schemas/item-health-row";
import { foldItemHealthDetail } from "@idhazh/common-contracts/fold-item-health-detail";
import { readArticleLabels } from "@idhazh/common-contracts/read-article-labels";
import { classifyCensusArticle } from "./classify-census-article";
import { flattenCensusCalls } from "./flatten-census-calls";
import type { DigestWorkerItem } from "./read-digest-worker-items";

const FINISHED_SIGNALS = new Set(["too_short", "not_prose", "boilerplate"]);
const AXES = [
  "change", "economic_power", "state_power", "borders", "personal_sphere",
] as const;

export function buildCensusRow(input: { item: DigestWorkerItem; date: string; runId: string }) {
  const { item, date, runId } = input;
  if (item.health !== null) return item.health;
  const common = {
    version: ITEM_HEALTH_ROW_VERSION,
    date, run_id: runId, item_id: item.selected.item_id, url_key: item.selected.url_key,
    source_id: item.selected.feed_id,
  };
  const article = item.article;
  if (article === null) {
    return ItemHealthRowSchema.parse({ ...common, stage: "plan", outcome: "failed", code: "not_attempted" });
  }
  const source = {
    ...readArticleLabels(article),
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
      ...common, ...source, summarize_ms: summary.summarize_ms, ...(returned ? totals : {}), ...calls,
      stage: "summarize", outcome: "failed", code, detail,
    });
  }
  const stances: Record<string, string | null> = {};
  for (const axis of AXES) {
    stances[`stance_on_${axis}`] = summary.stances?.[`stance-on-${axis.replaceAll("_", "-")}`] ?? null;
  }
  return ItemHealthRowSchema.parse({
    ...common, ...source, summarize_ms: summary.summarize_ms, ...totals, ...calls, ...stances,
    stage: "publish", outcome: "ok", code: article.failure_code,
    summary_words: summary.summary!.split(/[\t-\r\x1c-\x20\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/u).filter(Boolean).length,
    article_kind: summary.article_kind, sentiment: summary.sentiment,
  });
}
