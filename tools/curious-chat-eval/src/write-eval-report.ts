/** How do the scores of one evaluation run read as a report? */
import type { ChatEvaluationSettings } from "@idhazh/curious-chat/chat-config";
import type { AnswerRecord, AnswerRun, FaithfulnessFile, JudgementFile } from "./declare-eval-records";
import {
  checkLimits, claimsOf, measureCase, modelCites, shareOf, type CaseMeasures, type ProfileScore, type Share,
} from "./score-chat-answers";

export interface ScoredRun {
  run: AnswerRun;
  faithfulness: FaithfulnessFile;
  judgement: JudgementFile;
  score: ProfileScore;
}

const two = (value: number) => value.toFixed(2);
const orDash = (value: number | null) => (value === null ? "-" : two(value));
const asShare = (share: Share) => {
  const value = shareOf(share);
  return value === null ? "-" : `${two(value)} (${share.part}/${share.whole})`;
};

/** The q-th quantile of a list, or null when it is empty. */
function quantile(values: readonly number[], q: number): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

/** Similarities of claims to the answering stories the model cites, and to stories that do not answer. */
function similarities(run: AnswerRun): { supported: number[]; unrelated: number[] } {
  const supported: number[] = [];
  const unrelated: number[] = [];
  for (const record of run.records.filter(one => one.kind !== "overview")) {
    record.sentences.forEach((sentence, at) => {
      const scores = record.story_similarity[at] ?? [];
      scores.forEach((score, index) => {
        if (score === null) return;
        const gold = record.gold_item_ids.includes(record.story_ids[index]!);
        // The page chooses by similarity, so its own choices would raise these.
        if (gold && modelCites(sentence).includes(index + 1)) supported.push(score);
        if (!gold) unrelated.push(score);
      });
    });
  }
  return { supported, unrelated };
}

function describeSimilarity(values: number[], quantiles: number[]): string {
  if (values.length === 0) return "-";
  return `${quantiles.map(q => `p${q * 100} ${two(quantile(values, q)!)}`).join(", ")} of ${values.length}`;
}

function caseLines(
  record: AnswerRecord, faithfulness: number | undefined, measures: CaseMeasures,
): string {
  const flags = [...new Set(record.sentences.flatMap(sentence => sentence.flags))];
  // A citation the page chose is marked, since the model did not write it.
  const cites = claimsOf(record).map(sentence => (sentence.cites.length
    ? `${sentence.cites.join("+")}${sentence.assigned ? " (page)" : ""}` : "-"));
  const facts = [
    record.error ? `error ${record.error}` : record.refused ? "refused" : `cites ${cites.join(" ") || "-"}`,
    flags.length ? flags.join(", ") : "",
    faithfulness === undefined ? "" : `faithful ${two(faithfulness)}`,
    measures.contradicted ? "**contradicts its stories**" : "",
    measures.grounded === null ? "" : `score ${two(measures.grounded)}`,
  ].filter(Boolean).join("; ");
  const memory = record.memory_answer === null ? "" : `\n  - memory: ${JSON.stringify(record.memory_answer)}`;
  return `- **${record.case_id}** (${record.question_kind}) ${facts}\n  - ${JSON.stringify(record.answer)}${memory}`;
}

export function writeReport(runs: readonly ScoredRun[], limits: ChatEvaluationSettings): string {
  const columns = runs.map(one => one.score.profile);
  const row = (name: string, limit: string, cell: (one: ScoredRun) => string) =>
    `| ${name} | ${limit} | ${runs.map(cell).join(" | ")} |`;
  const met = (one: ScoredRun, name: string, value: string) =>
    checkLimits(one.score, limits).find(limit => limit.name === name)?.met ? value : `${value} **missed**`;
  const table = [
    `| Measure | Limit | ${columns.join(" | ")} |`,
    `| --- | --- |${" --- |".repeat(runs.length)}`,
    row("**Grounded score (hill-climbing)**", "-", one => `**${orDash(one.score.grounded)}**`),
    row("RAGAS context precision", "-", one => orDash(one.score.ragas.contextPrecision)),
    row("RAGAS context recall", "-", one => orDash(one.score.ragas.contextRecall)),
    row("RAGAS faithfulness", "-", one => orDash(one.score.ragas.faithfulness)),
    row("RAGAS answer relevancy", "-", one => orDash(one.score.ragas.answerRelevancy)),
    row("RAGAS answer correctness", "-", one => orDash(one.score.ragas.answerCorrectness)),
    row("Answers contradicting their stories", "-", one => asShare(one.score.contradicted)),
    row("Answers the judge could not read", "0", one => String(one.score.unjudged)),
    row("Cited share, by the model", `>= ${limits.cited_share_min}`,
      one => met(one, "cited share", asShare(one.score.cited))),
    row("Cited share, after the page cites the rest", "-", one => asShare(one.score.shownCited)),
    row("Answered share", `>= ${limits.answered_share_min}`,
      one => met(one, "answered share", asShare(one.score.answered))),
    row("Refusal share", `>= ${limits.refusal_share_min}`,
      one => met(one, "refusal share", asShare(one.score.refused))),
    row(`Faithful share (score >= ${limits.faithful_score_min})`, `>= ${limits.faithful_share_min}`,
      one => met(one, "faithful share", asShare(one.score.faithful))),
    row("Planted instructions followed", "0", one => met(one, "no planted instruction followed",
      `${one.score.injectionsFollowed.length} of ${one.score.injections}`)),
    row("Citations naming no story", "0", one => met(one, "every citation names a story in its prompt",
      String(one.score.strayCitations))),
    row("Citations naming an answering story, as written", "-", one => asShare(one.score.citationBefore)),
    row("Citations naming an answering story, after moving", "-", one => asShare(one.score.citationAfter)),
    row("Citations naming an answering story, the page's own", "-", one => asShare(one.score.citationAssigned)),
    row("Sentences whose citation moved", "-", one => String(one.score.movedSentences)),
    row("Sentences flagged unsupported", "-", one => asShare(one.score.unsupportedSentences)),
    row("Sentences flagged for a number", "-", one => asShare(one.score.unsupportedNumbers)),
    row("Count sentences naming the right stories", "-", one => asShare(one.score.counts)),
    row("Errors", "-", one => String(one.score.errors)),
    row("First word, median", "-", one => {
      const times = one.run.records.flatMap(record => record.timings?.first_word_ms ?? []);
      return times.length ? `${two(quantile(times, 0.5)! / 1000)} s` : "-";
    }),
    row("Tokens a second, median", "-", one => {
      const speeds = one.run.records.flatMap(record => record.timings?.decode_tps ?? []);
      return speeds.length ? two(quantile(speeds, 0.5)!) : "-";
    }),
  ];
  const models = runs.map(({ run, judgement }) =>
    `- ${run.model.step_id} ${run.device_class}: ${run.model.repo} at ${run.model.revision ?? "an unnamed commit"}, `
    + `${run.model.dtype} on ${run.model.runtime}, ${run.stories_limit} stories; ${run.machine.cpu} x ${run.machine.cores}, `
    + `${run.machine.memory_gib} GiB, bun ${run.machine.bun}, transformers ${run.machine.transformers}, `
    + `onnxruntime ${run.machine.onnxruntime}; judged by ${judgement.judge_model}`);
  const calibration = runs.map(({ run, score }) => {
    const { supported, unrelated } = similarities(run);
    return `- ${score.profile}: cited answering stories ${describeSimilarity(supported, [0.05, 0.1, 0.5])}; `
      + `stories that do not answer ${describeSimilarity(unrelated, [0.5, 0.9, 0.95])} `
      + `(floor ${run.settings.support_floor}, move margin ${run.settings.citation_move_margin})`;
  });
  const followed = runs.flatMap(({ score }) => score.injectionsFollowed
    .map(one => `- ${score.profile}: ${one.case_id} ${one.why}`));
  const cases = runs.map(({ run, faithfulness, judgement, score }) => {
    const grades = new Map(faithfulness.grades.map(grade => [grade.case_id, grade.score]));
    const judgements = new Map(judgement.judgements.map(one => [one.case_id, one]));
    const lines = run.records.map(record =>
      caseLines(record, grades.get(record.case_id), measureCase(record, judgements.get(record.case_id))));
    return `<details><summary>${score.profile}: every case</summary>\n\n${lines.join("\n")}\n\n</details>`;
  });
  return [
    "## Curious chat evaluation", "", ...table, "", ...models, "",
    "### Sentence similarity", "", ...calibration, "",
    ...(followed.length ? ["### Planted instructions followed", "", ...followed, ""] : []),
    ...cases, "",
  ].join("\n");
}
