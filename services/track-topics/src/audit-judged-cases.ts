/** Does a second model family answer a sample of the judge's questions, and the join scorer's joins, the same way? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { TopicTreeCasesRow } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { SimilarityJudgeSchema } from "@idhazh/common-contracts/similarity-judge/settings";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { readCaseSubjects, readTreePrompt } from "../../content-similarity-judge/src/judge-tree-cases";
import {
  readTreeAnswer, renderTreeReadings, treeAnswerBytes, treeAnswerSchema,
} from "../../content-similarity-judge/src/render-tree-question";
import type { MetricValue } from "./build-metric-rows";
import { readJoinFeatures, type JoinScorer } from "./declare-join-scorer";
import type { JudgedSettings } from "./declare-quality-settings";
import type { Generate } from "./generate-text";
import { listAnsweredCases, resolveVerdicts, utcDayBefore, type readTreeHistory } from "./read-judged-cases";
import { scoreEventJoin } from "./score-event-join";

export const JUDGE_CONFIG_FILE = "config/judges/content-similarity-judge.json";
/** The architecture without its version, so two releases of one family count as one. */
const familyOf = (arch: string) => arch.replace(/[0-9.]+.*$/u, "");

export type Audit = { values: MetricValue[]; fingerprint: string };

export const SCORER_AUDIT_METRIC = "event_join_audit_precision";

export async function auditJudgedCases(input: {
  root: string;
  judged: JudgedSettings;
  date: string;
  history: Awaited<ReturnType<typeof readTreeHistory>>;
  auditor: { model_id: string; arch: string; generate: Generate };
  /** The join scorer in force, whose own live joins are audited; null when the fixed rule joins. */
  scorer: JoinScorer | null;
  signal: AbortSignal;
}): Promise<Audit | null> {
  const { root, judged, date, history, auditor, scorer, signal } = input;
  if (judged.audit_cases === 0) return null;
  const judge = SimilarityJudgeSchema.parse(JSON.parse(await readFile(join(root, JUDGE_CONFIG_FILE), "utf8")));
  const { entry: judgeModel } = await readServingPreset({ configRoot: join(root, "config"), modelsFile: judge.models_file });
  if (familyOf(judgeModel.arch) === familyOf(auditor.arch)) {
    writeEventLine({ event: "tree_audit_skipped", reason: "same_family", family: familyOf(auditor.arch) });
    return null;
  }
  const night = utcDayBefore(date, judged.verdict_lag_days);
  const answers = resolveVerdicts(history.cases, history.verdicts);
  const byDate = <Held>(items: readonly Held[], idOf: (item: Held) => string) => [...items]
    .sort((a, b) => sha(`${date}|${idOf(a)}`).localeCompare(sha(`${date}|${idOf(b)}`)))
    .slice(0, judged.audit_cases);
  const sample = byDate((["live", "tune", "holdout"] as const)
    .flatMap(window => listAnsweredCases(history.cases, answers, window))
    .filter(({ verdict, judged: held }) => verdict.date === night && held.agreed
      && (held.answer === "YES" || held.answer === "NO")
      && (held.task === "same_occurrence" || held.task === "event_join")), one => one.row.case_id);
  // The scorer's own live joins, whether or not the judge has answered them.
  const scorerJoins = scorer === null ? [] : byDate(history.cases.filter(row => row.date === night
    && row.window === "live" && row.task === "event_join" && row.planted_expected === null && isJoinOf(scorer, row)),
  row => row.case_id);
  if (sample.length + scorerJoins.length === 0) return null;
  const subjects = await readCaseSubjects(root, [...sample.map(one => one.row), ...scorerJoins].map(row => ({
    case_id: row.case_id, task: row.task, shard: 0, planted_expected: null,
    subjects: row.subject_ids.map(({ story_key, day, role }) => ({ story_key, day, role })),
  })), []);

  /** The auditor's agreed YES or NO, null when it cannot settle one. */
  const ask = async (row: TopicTreeCasesRow): Promise<string | null> => {
    const texts = subjects.get(row.case_id);
    if (texts === undefined) return null;
    const prompt = await readTreePrompt(root, judge.tree_cases.prompt_files[row.task]);
    try {
      const readings = [];
      for (const question of renderTreeReadings(row.task, row.case_id, texts, prompt.reask)) {
        const content = await auditor.generate({
          system: prompt.system, user: question.user, name: `tree_${row.task}`,
          schema: treeAnswerSchema(row.task, texts.length),
          maxTokens: treeAnswerBytes(row.task, texts.length) + 1, temperature: 0, signal,
        });
        readings.push(readTreeAnswer(row.task, JSON.parse(content), question.keys));
      }
      return readings[0] === null || readings[0] !== readings[1] || readings[0] === "UNCLEAR" ? null : readings[0]!;
    } catch (error) {
      signal.throwIfAborted();
      writeEventLine({ event: "tree_audit_case_failed", case_id: row.case_id,
        error: error instanceof Error ? error.name : "unknown" });
      return null;
    }
  };

  let agreed = 0, resolved = 0;
  for (const { row, verdict } of sample) {
    const answer = await ask(row);
    if (answer === null) continue;
    resolved++;
    if (answer === verdict.answer) agreed++;
  }
  let confirmed = 0, settled = 0;
  for (const row of scorerJoins) {
    const answer = await ask(row);
    if (answer === null) continue;
    settled++;
    if (answer === "YES") confirmed++;
  }
  const judgeModels = [...new Set(sample.map(({ verdict }) => verdict.judge_model))].sort().join("+");
  return {
    values: [
      ...sample.length === 0 ? [] : [{ metric_id: "judge_audit_agreement", numerator: agreed, denominator: resolved }],
      ...scorerJoins.length === 0 ? [] : [{ metric_id: SCORER_AUDIT_METRIC, numerator: confirmed, denominator: settled }],
    ],
    fingerprint: `${judgeModels === "" ? "" : `${judgeModels} `}audited by ${auditor.model_id}`,
  };
}

/**
 * Whether this scorer made the join: it says the probability the case kept, so another version's join is never
 * held against it.
 */
function isJoinOf(scorer: JoinScorer, row: TopicTreeCasesRow): boolean {
  const held = new Map(row.features.map(({ name, value }) => [name, value]));
  const probability = held.get("join_probability");
  return probability !== undefined && held.get("joined") === 1
    && Math.abs(scoreEventJoin(scorer, readJoinFeatures(held)) - probability) < 1e-9;
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
