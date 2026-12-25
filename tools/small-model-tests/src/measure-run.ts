/** What do one run's timings add up to, and where do its answers differ from production's? */
import type { Answer, ArticleSet, ShardResult, TaskName, TestArticle } from "./declare-test-contracts";
import { median, modelName } from "./render-summary";

/** How a declined stance reads; readStanceLabels gives every decline value this label. */
export const DECLINED = "none";

export const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? value as Record<string, unknown> : {};

export const known = (values: (number | null | undefined)[]) =>
  values.filter((value): value is number => typeof value === "number");

export const mean = (values: number[]) => values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;

export const seconds = (answer: Answer) => (answer.elapsed_ms ?? answer.wall_ms) / 1000;

export const chosenTags = (answer: Answer): string[] =>
  Object.entries(record(answer.answer?.tags)).filter(([, value]) => value === true).map(([tag]) => tag);

export const findModel = (results: readonly ShardResult[], task: TaskName, model: string) =>
  results.find(result => result.task === task)?.models.find(entry => modelName(entry) === model);

export const findAnswer = (results: readonly ShardResult[], task: TaskName, model: string, article: string) =>
  findModel(results, task, model)?.answers.find(answer => answer.article_id === article);

/** `picked`: the model took a side production did not. `dropped`: the reverse. `other`: a different side. */
export type Difference = "same" | "picked" | "dropped" | "other";

export function compareStance(reference: string, answer: string, labels: Record<string, string>): Difference {
  if (reference === answer) return "same";
  if (labels[reference] === DECLINED) return "picked";
  return labels[answer] === DECLINED ? "dropped" : "other";
}

/** How one model's answers on one article compare with production's; null where either is missing. */
export function articleDifferences(
  results: readonly ShardResult[], article: TestArticle, model: string, labels: Record<string, string>,
): { stance: Difference[] | null; tagsSame: boolean | null } {
  const reference = article.reference;
  const stance = findAnswer(results, "stance", model, article.id)?.answer;
  const tagged = findAnswer(results, "tags", model, article.id);
  return {
    stance: reference?.stances && stance ? Object.entries(reference.stances).map(([axis, value]) =>
      compareStance(value, String(record(stance.stances)[axis]), labels)) : null,
    tagsSame: reference && tagged?.answer ? chosenTags(tagged).sort().join() === [...reference.tags].sort().join() : null,
  };
}

export type TaskTotals = { seconds: number | null; tps: number | null; failed: number; total: number };

export function taskTotals(results: readonly ShardResult[], task: TaskName, model: string): TaskTotals {
  const answers = findModel(results, task, model)?.answers ?? [];
  const usable = answers.filter(answer => answer.answer !== null);
  return {
    seconds: mean(usable.map(seconds)),
    tps: median(usable.map(answer => answer.timings?.predicted_per_second)),
    failed: answers.length - usable.length,
    total: answers.length,
  };
}

export function modelTotals(results: readonly ShardResult[], set: ArticleSet, model: string, labels: Record<string, string>) {
  const entries = results.flatMap(result => result.models.filter(entry => modelName(entry) === model));
  const differences = set.articles.map(article => articleDifferences(results, article, model, labels));
  const stances = differences.flatMap(entry => entry.stance ?? []);
  const tags = differences.flatMap(entry => entry.tagsSame === null ? [] : [entry.tagsSame]);
  const peaks = known(entries.map(entry => entry.peak_memory_bytes));
  return {
    model,
    summary: taskTotals(results, "summarize", model),
    stance: taskTotals(results, "stance", model),
    tags: taskTotals(results, "tags", model),
    loadSeconds: mean(known(entries.map(entry => entry.readiness?.load_ms)).map(ms => ms / 1000)),
    peakBytes: peaks.length ? Math.max(...peaks) : null,
    stanceCounts: {
      total: stances.length,
      same: stances.filter(entry => entry === "same").length,
      picked: stances.filter(entry => entry === "picked").length,
      dropped: stances.filter(entry => entry === "dropped").length,
      other: stances.filter(entry => entry === "other").length,
    },
    tagCounts: { total: tags.length, same: tags.filter(Boolean).length },
    // Every article: production chose no tag and so did the model.
    noTagsAnywhere: set.articles.length > 0 && set.articles.every(article => {
      const answer = findAnswer(results, "tags", model, article.id);
      return article.reference?.tags.length === 0 && !!answer?.answer && chosenTags(answer).length === 0;
    }),
  };
}

export type ModelTotals = ReturnType<typeof modelTotals>;

/** Production's own numbers on the same articles, or null when no article has its answer. */
export function productionTotals(set: ArticleSet) {
  const references = set.articles.flatMap(article => article.reference ? [article.reference] : []);
  if (!references[0]) return null;
  const summaryMs = mean(known(references.map(answer => answer.summary_ms)));
  const peaks = known(references.map(answer => answer.peak_memory_bytes));
  return {
    model: references[0].model_id,
    seconds: summaryMs === null ? null : summaryMs / 1000,
    tps: median(references.map(answer => answer.decode_tokens_per_s)),
    peakBytes: peaks.length ? Math.max(...peaks) : null,
  };
}

export type ProductionTotals = ReturnType<typeof productionTotals>;
