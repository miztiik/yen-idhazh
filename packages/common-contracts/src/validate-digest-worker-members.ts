/** How do sealed digest worker members identify the same selected work? */
import { createHash } from "node:crypto";
import type { Article } from "./schemas/article.schema";
import type { EvalRow } from "./schemas/eval-row.schema";
import type { ItemHealthRow } from "./schemas/item-health-row.schema";
import type { PipelineInputs } from "./schemas/pipeline-inputs.schema";
import type { DigestSelectedArticlesArtifact } from "./schemas/selected-article.schema";
import type { Summary } from "./schemas/summary.schema";
import type { VisualDecision } from "./schemas/visual-decision.schema";

type SelectedArticle = DigestSelectedArticlesArtifact["articles"][number];
const degraded = new Set(["too_short", "not_prose", "boilerplate"]);

function sourceWords(text: string): string[] {
  return text.split(/[\p{White_Space}\u001c-\u001f]+/u).filter(Boolean);
}

function validateContextCrop(
  article: Article, selected: SelectedArticle, summary: Summary | null, evalRow: EvalRow | null,
): void {
  if (article.text === null) throw new Error("Digest context crop has no saved text");
  // Extraction can collapse whitespace, but it cannot replace or reorder words.
  const retained = sourceWords(article.text);
  const full = sourceWords(selected.article_text);
  if (retained.length !== article.word_count || full.length !== article.source_word_count
    || retained.some((word, index) => word !== full[index])) {
    throw new Error("Digest context crop does not match the selected source prefix and word counts");
  }
  if (summary !== null && summary.source_truncated !== article.truncated) {
    throw new Error("Digest summary truncation does not match its context-cropped article");
  }
  if (evalRow !== null && (evalRow.truncation_flagged !== article.truncated
    || evalRow.source_words !== article.word_count || evalRow.source_words_before_cap !== article.source_word_count
    || evalRow.source_digest !== createHash("sha256").update(article.text, "utf8").digest("hex"))) {
    throw new Error("Digest evaluation source evidence does not match its context-cropped article");
  }
}

export function validateDigestWorkerMembers(input: {
  selected: SelectedArticle;
  runId: string;
  date: string;
  shard: number;
  inputs: PipelineInputs | null;
  article: Article | null;
  summary: Summary | null;
  evalRow: EvalRow | null;
  visual: VisualDecision | null;
  health: ItemHealthRow | null;
}): void {
  const { selected, runId, date, shard, inputs, article, summary, evalRow, visual, health } = input;
  const matches = (row: { item_id: string; url_key: string }) =>
    row.item_id === selected.item_id && row.url_key === selected.url_key;
  if (article !== null && (!matches(article)
    || article.canonical_url !== selected.canonical_url || article.source_id !== selected.feed_id
    || article.title !== selected.title)) {
    throw new Error("Digest article identity does not match the selected work");
  }
  if (summary !== null && !matches(summary)) throw new Error("Digest summary identity does not match the selected work");
  if (evalRow !== null && (summary?.status !== "ok" || !matches(evalRow)
    || evalRow.date !== date || evalRow.run_id !== runId || evalRow.source_url !== selected.canonical_url
    || evalRow.model_id !== summary.model_id || evalRow.output_digest !== summary.output_digest)) {
    throw new Error("Digest evaluation identity does not match the selected work");
  }
  if (article?.context_cropped === true) validateContextCrop(article, selected, summary, evalRow);
  if (visual !== null && (!matches(visual) || summary?.status !== "ok" || visual.model_id !== summary.model_id)) {
    throw new Error("Digest visual decision identity does not match its summary");
  }
  if (health === null) return;
  if (!matches(health) || health.date !== date || health.run_id !== runId
    || health.canonical_url !== selected.canonical_url || health.source_id !== selected.feed_id
    || health.machine_shard !== shard || health.machine_job !== "work") {
    throw new Error("Digest health identity does not match the selected work");
  }
  if (article === null || inputs === null) throw new Error("Sealed worker item requires its article and pipeline inputs");
  if (article.extractor_version !== inputs.extractor_version || article.sanitizer_version !== inputs.sanitizer_version) {
    throw new Error("Digest article does not match the pipeline input versions");
  }
  const articleDegraded = article.status === "ok" && degraded.has(article.failure_code ?? "");
  const outcome = article.status !== "ok" ? "failed"
    : articleDegraded || summary?.status === "ok" ? "ok" : "failed";
  if (health.outcome !== outcome) throw new Error("Sealed item-health outcome does not match article and summary");
  if (article.status === "ok" && !articleDegraded && summary === null) {
    throw new Error("A sealed usable article has no summary member");
  }
}
