/** Does a second model family answer a sample of the judge's questions the way the judge did? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { SimilarityJudgeSchema } from "@idhazh/common-contracts/similarity-judge/settings";
import { readServingPreset } from "@idhazh/llama-serving/settings";
import { readCaseSubjects, readTreePrompt } from "../../content-similarity-judge/src/judge-tree-cases";
import {
  readTreeAnswer, renderTreeReadings, treeAnswerBytes, treeAnswerSchema,
} from "../../content-similarity-judge/src/render-tree-question";
import type { MetricValue } from "./build-metric-rows";
import type { JudgedSettings } from "./declare-quality-settings";
import type { Generate } from "./generate-text";
import { listAnsweredCases, resolveVerdicts, utcDayBefore, type readTreeHistory } from "./read-judged-cases";

export const JUDGE_CONFIG_FILE = "config/judges/content-similarity-judge.json";
/** The architecture without its version, so two releases of one family count as one. */
const familyOf = (arch: string) => arch.replace(/[0-9.]+.*$/u, "");

export type Audit = { values: MetricValue[]; fingerprint: string };

export async function auditJudgedCases(input: {
  root: string;
  judged: JudgedSettings;
  date: string;
  history: Awaited<ReturnType<typeof readTreeHistory>>;
  auditor: { model_id: string; arch: string; generate: Generate };
  signal: AbortSignal;
}): Promise<Audit | null> {
  const { root, judged, date, history, auditor, signal } = input;
  if (judged.audit_cases === 0) return null;
  const judge = SimilarityJudgeSchema.parse(JSON.parse(await readFile(join(root, JUDGE_CONFIG_FILE), "utf8")));
  const { entry: judgeModel } = await readServingPreset({ configRoot: join(root, "config"), modelsFile: judge.models_file });
  if (familyOf(judgeModel.arch) === familyOf(auditor.arch)) {
    writeEventLine({ event: "tree_audit_skipped", reason: "same_family", family: familyOf(auditor.arch) });
    return null;
  }
  const night = utcDayBefore(date, judged.verdict_lag_days);
  const answers = resolveVerdicts(history.cases, history.verdicts);
  const sample = (["live", "tune", "holdout"] as const).flatMap(window => listAnsweredCases(history.cases, answers, window))
    .filter(({ verdict, judged: held }) => verdict.date === night && held.agreed
      && (held.answer === "YES" || held.answer === "NO")
      && (held.task === "same_occurrence" || held.task === "event_join"))
    .sort((a, b) => sha(`${date}|${a.row.case_id}`).localeCompare(sha(`${date}|${b.row.case_id}`)))
    .slice(0, judged.audit_cases);
  if (sample.length === 0) return null;
  const subjects = await readCaseSubjects(root, sample.map(({ row }) => ({
    case_id: row.case_id, task: row.task, shard: 0, planted_expected: null, topic_name: null,
    subjects: row.subject_ids.map(({ story_key, day, role }) => ({ story_key, day, role })),
  })), []);

  let agreed = 0, resolved = 0;
  for (const { row, verdict } of sample) {
    const texts = subjects.get(row.case_id);
    if (texts === undefined) continue;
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
      if (readings[0] === null || readings[0] !== readings[1] || readings[0] === "UNCLEAR") continue;
      resolved++;
      if (readings[0] === verdict.answer) agreed++;
    } catch (error) {
      signal.throwIfAborted();
      writeEventLine({ event: "tree_audit_case_failed", case_id: row.case_id,
        error: error instanceof Error ? error.name : "unknown" });
    }
  }
  const judgeModels = [...new Set(sample.map(({ verdict }) => verdict.judge_model))].sort().join("+");
  return {
    values: [{ metric_id: "judge_audit_agreement", numerator: agreed, denominator: resolved }],
    fingerprint: `${judgeModels} audited by ${auditor.model_id}`,
  };
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");
