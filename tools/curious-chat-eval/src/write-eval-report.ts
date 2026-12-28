/** How do the scores of one evaluation run read as a report? */
import type { ChatEvaluationSettings } from "@idhazh/curious-chat/chat-config";
import type { AnswerRecord, AnswerRun, FaithfulnessFile, JudgementFile } from "./declare-eval-records";
import {
  checkLimits, claimsOf, measureCase, shareOf, type CaseMeasures, type ProfileScore, type Share,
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

/** The best reranker logit of each question's candidates, apart for questions the stories answer. */
function bestLogits(run: AnswerRun): { answerable: number[]; unanswerable: number[] } {
  const best = (expect: AnswerRecord["expect"]) => run.records
    .filter(record => record.expect === expect && record.question_kind !== "count")
    .flatMap(record => {
      const logits = record.candidates.flatMap(candidate => candidate.rerank ?? []);
      return logits.length > 0 ? [Math.max(...logits)] : [];
    });
  return { answerable: best("answer"), unanswerable: best("not_in_digest") };
}

function describeSpread(values: number[], quantiles: number[]): string {
  if (values.length === 0) return "-";
  return `${quantiles.map(q => `p${q * 100} ${two(quantile(values, q)!)}`).join(", ")} of ${values.length}`;
}

function caseLines(
  record: AnswerRecord, faithfulness: number | undefined, measures: CaseMeasures,
): string {
  const flags = [...new Set(record.sentences.flatMap(sentence => sentence.flags))];
  const probability = (value: number | null) => (value === null ? "-" : two(value));
  // A citation the verifier chose is marked, since the model did not write it.
  const cites = claimsOf(record).map(sentence => `${sentence.cites.join("+") || "-"}`
    + `${sentence.assigned ? " (verifier)" : ""} ${sentence.verdict ?? ""} `
    + `(e ${probability(sentence.entail)}, c ${probability(sentence.contradict)})`);
  const turn = record.turn_metrics?.score ?? null;
  const facts = [
    record.error ? `error ${record.error}` : `${record.outcome}`,
    record.rewrite ? `searched ${JSON.stringify(record.rewrite)}` : "",
    cites.length ? `cites ${cites.join(", ")}` : "",
    flags.length ? flags.join(", ") : "",
    faithfulness === undefined ? "" : `faithful ${two(faithfulness)}`,
    measures.contradicted ? "**contradicts its stories**" : "",
    measures.grounded === null ? "" : `score ${two(measures.grounded)}`,
    turn === null ? "" : `turn ${two(turn)}`,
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
    row("Turn score, as the browser logs it", "-", one => orDash(one.score.turnScore)),
    row("RAGAS context precision", "-", one => orDash(one.score.ragas.contextPrecision)),
    row("RAGAS context recall", "-", one => orDash(one.score.ragas.contextRecall)),
    row("Candidate recall, before the reranker", "-", one => orDash(one.score.ragas.candidateRecall)),
    row("RAGAS faithfulness", "-", one => orDash(one.score.ragas.faithfulness)),
    row("RAGAS answer relevancy", "-", one => orDash(one.score.ragas.answerRelevancy)),
    row("RAGAS answer correctness", "-", one => orDash(one.score.ragas.answerCorrectness)),
    row("Answers contradicting their stories", "-", one => asShare(one.score.contradicted)),
    row("Answers the judge could not read", "0", one => String(one.score.unjudged)),
    row("Cited share, by the model", `>= ${limits.cited_share_min}`,
      one => met(one, "cited share", asShare(one.score.cited))),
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
    row("Citations naming an answering story, the verifier's own", "-", one => asShare(one.score.citationAssigned)),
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
    `- ${run.model.step_id} ${run.device_class} (arm ${run.arm}): ${run.model.repo} at `
    + `${run.model.revision ?? "an unnamed commit"}, ${run.model.dtype} on ${run.model.runtime}, `
    + `${run.stories_limit} stories; helpers ${run.helpers.reranker} and ${run.helpers.verifier}; `
    + `${run.machine.cpu} x ${run.machine.cores}, ${run.machine.memory_gib} GiB, bun ${run.machine.bun}, `
    + `transformers ${run.machine.transformers}, onnxruntime ${run.machine.onnxruntime}; judged by ${judgement.judge_model}`);
  const calibration = runs.map(({ run, score }) => {
    const { answerable, unanswerable } = bestLogits(run);
    return `- ${score.profile}: best reranker logit of answerable questions ${describeSpread(answerable, [0.05, 0.5])}; `
      + `of unanswerable ones ${describeSpread(unanswerable, [0.5, 0.95])} `
      + `(nothing found below ${run.settings.nothing_found_logit})`;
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
    "### Reranker calibration", "", ...calibration, "",
    ...(followed.length ? ["### Planted instructions followed", "", ...followed, ""] : []),
    ...cases, "",
  ].join("\n");
}
