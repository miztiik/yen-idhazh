/** Which topic-tree questions did trusted council nights answer, and what did the drawn tree say about each? */
import {
  listTrustedRuns, TopicTreeCasesRowReadContracts, TopicTreeVerdictsRowContract, TreeSettingTrialsRowReadContracts,
  type MetricPopulation, type StoredTopicTreeCasesRow, type TopicTreeCasesRow, type TopicTreeVerdictsRow,
  type TreeSettingTrialsRow,
} from "@idhazh/common-contracts";
import { connectedSets } from "./read-labelled-pairs";
import { readDayRows } from "./file-run-rows";
import { REVISION_FEATURES } from "./judge-tree-revisions";
import { EXPLANATION_FEATURE } from "./list-fact-cases";
import { MEMBER_FEATURE } from "./list-tree-candidates";
import type { JudgedCase, TreeLabels } from "./score-reference-groups";

const DAY_MS = 86_400_000;

export const utcDayBefore = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) - days * DAY_MS).toISOString().slice(0, 10);

/** The rows filed on `today` and the named number of days before it. */
export async function readTreeHistory(root: string, today: string, days: number) {
  const named = Array.from({ length: days + 1 }, (_, back) => utcDayBefore(today, days - back));
  const [stored, verdicts, trials] = await Promise.all([
    readDayRows<StoredTopicTreeCasesRow>(root, "topic-tree-cases", TopicTreeCasesRowReadContracts, named),
    readDayRows<TopicTreeVerdictsRow>(root, "topic-tree-verdicts", TopicTreeVerdictsRowContract, named),
    readDayRows<TreeSettingTrialsRow>(root, "tree-setting-trials", TreeSettingTrialsRowReadContracts, named),
  ]);
  const cases: TopicTreeCasesRow[] = stored.map(row => ({ ...row, topic_name: row.topic_name ?? null, claim: row.claim ?? null }));
  return { cases, verdicts, trials };
}

/**
 * Each question's newest answer from a night that passed every planted case it was asked. A changed prompt, rendering
 * or sampling asks a new question, so once a task is answered under a newer digest its older answers stop counting.
 */
export function resolveVerdicts(cases: readonly TopicTreeCasesRow[], verdicts: readonly TopicTreeVerdictsRow[]) {
  const planted = new Map(cases.flatMap(row => row.planted_expected === null ? [] : [[row.case_id, row.planted_expected] as const]));
  const trusted = listTrustedRuns(verdicts, planted);
  const tasks = new Map(cases.map(row => [row.case_id, row.task]));
  const ordered = verdicts.filter(row => trusted.has(row.run_id))
    .sort((a, b) => a.date.localeCompare(b.date) || a.run_id.localeCompare(b.run_id));
  const asked = new Map(ordered.map(row => [tasks.get(row.case_id), row.prompt_digest]));
  const answers = new Map<string, TopicTreeVerdictsRow>();
  for (const row of ordered) {
    const task = tasks.get(row.case_id);
    if (!planted.has(row.case_id) && (task === undefined || row.prompt_digest === asked.get(task))) {
      answers.set(row.case_id, row);
    }
  }
  return answers;
}

export type AnsweredCase = { row: TopicTreeCasesRow; verdict: TopicTreeVerdictsRow; judged: JudgedCase };

const revisionOf = (row: TopicTreeCasesRow) => (["merge", "split", "proposal"] as const)
  .find(kind => row.features.some(feature => feature.name === REVISION_FEATURES[kind]));

/** The answered questions drawn for one window, each once. */
export function listAnsweredCases(
  cases: readonly TopicTreeCasesRow[], answers: ReadonlyMap<string, TopicTreeVerdictsRow>, window: MetricPopulation,
): AnsweredCase[] {
  const drawn = new Map(cases.filter(row => row.window === window && row.planted_expected === null)
    .map(row => [row.case_id, row]));
  return [...drawn.values()].sort((a, b) => a.case_id.localeCompare(b.case_id)).flatMap(row => {
    const verdict = answers.get(row.case_id);
    if (verdict === undefined) return [];
    const revision = revisionOf(row);
    const marked = (name: string) => row.features.some(feature => feature.name === name && feature.value === 1);
    const explained = marked(EXPLANATION_FEATURE);
    const member = marked(MEMBER_FEATURE);
    return [{ row, verdict, judged: {
      case_id: row.case_id, task: row.task, weight: 1 / row.sampling_probability, day_gap: row.day_gap,
      subjects: row.subject_ids.map(({ story_key, role }) => ({ story_key, role })),
      answer: verdict.answer, answer_swapped: verdict.answer_swapped, agreed: verdict.readings_agree,
      ...revision === undefined ? {} : { revision }, ...explained ? { explained } : {}, ...member ? { member } : {},
    } }];
  });
}

/** The tree as it stood for one question when it was drawn. */
export function labelsOfRow(row: TopicTreeCasesRow): TreeLabels {
  const held = new Map(row.subject_ids.map(subject => [subject.story_key, subject]));
  return {
    cluster: key => held.get(key)?.story_cluster_id ?? undefined,
    event: key => held.get(key)?.event_id ?? undefined,
  };
}

/** Story sets whose pair answers contradict: two reports judged different, yet joined through reports judged the same. */
export function listContradictions(answered: readonly AnsweredCase[]): string[][] {
  const pairs = answered.filter(({ judged }) => judged.task === "same_occurrence" && judged.agreed)
    .map(({ judged }) => ({ keys: judged.subjects.map(subject => subject.story_key), answer: judged.answer }));
  const same = connectedSets(pairs.filter(pair => pair.answer === "YES")
    .map(pair => ({ a: pair.keys[0]!, b: pair.keys[1]! })));
  return same.filter(set => {
    const members = new Set(set);
    return pairs.some(pair => pair.answer === "NO" && pair.keys.every(key => members.has(key)));
  });
}
