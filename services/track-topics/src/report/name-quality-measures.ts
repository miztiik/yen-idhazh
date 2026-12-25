/** What is each quality measure and stage called, and how is its value and target written? */
import type { MeasureId, QualityMeasure } from "../declare-topic-contracts";
import { percent } from "./format-report-text";

export const MEASURE_NAMES: Record<MeasureId, string> = {
  outlier_share: "Unassigned stories", silhouette: "Silhouette", dbcv: "DBCV density validity",
  coherence_cv: "Coherence (C_v)", keyword_diversity: "Keyword variety", largest_topic_share: "Largest topic share",
  label_faithfulness: "Name faithfulness", label_parse_rate: "Replies parsed", digest_pass_rate: "Digests passed",
  new_unassigned_share: "New stories unassigned",
};

export const MEASURE_MEANING: Record<MeasureId, string> = {
  outlier_share: "Stories no topic claims.",
  silhouette: "How clearly topics separate on the clustering projection.",
  dbcv: "How dense and separate the clusters are.",
  coherence_cv: "Whether a topic's keywords occur together.",
  keyword_diversity: "Whether topics use their own words.",
  largest_topic_share: "Whether one topic swallows the rest.",
  label_faithfulness: "How close each name is to its topic's stories.",
  label_parse_rate: "Model replies that came back usable.",
  digest_pass_rate: "Event summaries that passed the fact checks.",
  new_unassigned_share: "New stories the saved topics do not cover.",
};

const SHARES = new Set<MeasureId>([
  "outlier_share", "keyword_diversity", "largest_topic_share", "label_parse_rate", "digest_pass_rate",
  "new_unassigned_share",
]);

export const measureValue = (id: MeasureId, value: number | null) => value === null ? "not measured"
  : SHARES.has(id) ? percent(value) : value.toFixed(2);

export function targetText(measure: QualityMeasure): string {
  const { id, at_least, at_most } = measure;
  if (at_least !== null && at_most !== null) return `${measureValue(id, at_least)} to ${measureValue(id, at_most)}`;
  if (at_least !== null) return `${measureValue(id, at_least)} or more`;
  return at_most === null ? "none" : `${measureValue(id, at_most)} or less`;
}

export const STAGE_NAMES: Record<string, string> = {
  embed: "Embed stories", fit: "Fit topics", assign: "Place new stories", link: "Link events",
  label: "Name topics", digest: "Digest events", briefing: "Write briefing", score: "Score names",
};

export const FIT_REASONS: Record<string, string> = {
  first_run: "no saved map", recipe_changed: "encoder or settings changed", requested: "asked for",
  drift: "new stories stopped fitting", scheduled: "weekly refit",
};
