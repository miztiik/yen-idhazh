/** What did the judge say about each report of the newest days' story clusters? */
import { parseGrouping, type TopicTreeCasesRow, type TopicTreeVerdictsRow } from "@idhazh/common-contracts";
import type { ReportMark, ViewClusterDay, ViewReport } from "@idhazh/common-contracts/schemas/topic-tree-view";
import type { ViewFacts } from "./declare-view-facts";
import { clipText, NAME_CHARS, type ViewMap, type ViewNames } from "./name-view-records";

const TITLE_CHARS = 300;
/** Which reports a long row keeps first. */
const KEPT_FIRST: readonly ReportMark[] = ["intruder", "missing", "agreed", "unjudged"];

export type JudgedAnswers = {
  cases: readonly (Pick<TopicTreeCasesRow, "case_id" | "task" | "planted_expected">
    & { subject_ids: readonly { story_key: string }[] })[];
  /** Each question's newest trusted answer, by case id. */
  answers: ReadonlyMap<string, Pick<TopicTreeVerdictsRow, "answer" | "readings_agree">>;
};

type ViewStory = ViewFacts["stories"][number];

const pairKey = (a: string, b: string) => a < b ? `${a}|${b}` : `${b}|${a}`;

/** Net agreed votes that two reports tell one occurrence, by their source address keys. */
export function tallyJudgedPairs(judged: JudgedAnswers): Map<string, number> {
  const votes = new Map<string, number>();
  const add = (a: string, b: string, same: boolean) =>
    votes.set(pairKey(a, b), (votes.get(pairKey(a, b)) ?? 0) + (same ? 1 : -1));
  const asked = new Map(judged.cases.filter(row => row.planted_expected === null).map(row => [row.case_id, row]));
  for (const [caseId, row] of asked) {
    const verdict = judged.answers.get(caseId);
    if (verdict === undefined || !verdict.readings_agree || verdict.answer === null || verdict.answer === "UNCLEAR") continue;
    const keys = row.subject_ids.map(subject => subject.story_key);
    if (row.task === "same_occurrence" && keys.length === 2) add(keys[0]!, keys[1]!, verdict.answer === "YES");
    if (row.task !== "block_grouping") continue;
    const groups = new Map(parseGrouping(verdict.answer).occurrences.flatMap((members, at) =>
      members.map(key => [key, at] as const)));
    for (const [index, a] of keys.entries()) {
      for (const b of keys.slice(index + 1)) {
        if (groups.has(a) && groups.has(b)) add(a, b, groups.get(a) === groups.get(b));
      }
    }
  }
  return votes;
}

/** Sets of keys joined by agreed yes votes. */
function yesGroups(keys: readonly string[], partners: ReadonlyMap<string, readonly string[]>): string[][] {
  const wanted = new Set(keys);
  const seen = new Set<string>();
  return keys.flatMap(start => {
    if (seen.has(start)) return [];
    seen.add(start);
    const group = [start];
    for (let at = 0; at < group.length; at++) {
      for (const next of partners.get(group[at]!) ?? []) {
        if (wanted.has(next) && !seen.has(next)) {
          seen.add(next);
          group.push(next);
        }
      }
    }
    return [group];
  });
}

export function markDayClusters(input: {
  facts: ViewFacts;
  map: ViewMap;
  names: ViewNames;
  judged: JudgedAnswers | null;
  dates: readonly string[];
  limits: { clusters: number; reports: number };
}): ViewClusterDay[] {
  const { facts, names, limits } = input;
  const published = new Map(input.map.stories.map(story => [story.story_id, story]));
  const centrals = new Map(input.map.story_groups.map(group => [group.group_id, group.central_story_id]));
  const votes = input.judged === null ? new Map<string, number>() : tallyJudgedPairs(input.judged);
  const partners = new Map<string, string[]>();
  for (const [pair, vote] of votes) {
    if (vote <= 0) continue;
    const [a, b] = pair.split("|") as [string, string];
    partners.set(a, [...partners.get(a) ?? [], b]);
    partners.set(b, [...partners.get(b) ?? [], a]);
  }
  const net = (a: string, b: string) => votes.get(pairKey(a, b)) ?? 0;
  const byTime = (a: ViewStory, b: ViewStory) => a.published_at.localeCompare(b.published_at) || a.story_id.localeCompare(b.story_id);
  const sorted = [...facts.stories].sort(byTime);
  const clusters = Map.groupBy(sorted, story => story.cluster_id);
  const storyOf = new Map(sorted.map(story => [story.url_key, story]));

  const report = (story: ViewStory, mark: ReportMark): ViewReport => {
    const row = published.get(story.story_id);
    return {
      story_id: story.story_id, at: story.published_at,
      source: clipText(row?.source_name ?? "", NAME_CHARS) || "Not in this window",
      title: clipText(row?.title ?? "", TITLE_CHARS) || "An earlier report", mark,
    };
  };

  function markCluster(clusterId: string, members: readonly ViewStory[]) {
    const keys = [...new Set(members.map(story => story.url_key))];
    const central = members.find(story => story.story_id === centrals.get(clusterId))?.url_key ?? keys[0]!;
    const groups = yesGroups(keys, partners).filter(group => group.length > 1)
      .sort((a, b) => b.length - a.length || Number(b.includes(central)) - Number(a.includes(central)));
    const disputed = keys.some((a, index) => keys.slice(index + 1).some(b => net(a, b) < 0));
    // With no agreed pair the central report stands for the cluster only where some verdict weighed it.
    const weighed = keys.some(key => key !== central && votes.has(pairKey(central, key)));
    const core = new Set(groups[0] ?? (disputed && weighed ? [central] : []));
    const markOf = (key: string): ReportMark => core.has(key) ? "agreed"
      : [...core].reduce((sum, other) => sum + net(key, other), 0) < 0 ? "intruder" : "unjudged";
    const belonging = keys.filter(key => markOf(key) !== "intruder");
    const inside = new Set(keys);
    const missing = [...new Set(belonging.flatMap(key => partners.get(key) ?? []))]
      .flatMap(key => inside.has(key) || !storyOf.has(key) ? [] : [storyOf.get(key)!]);
    const marked = [...members.map(story => ({ story, mark: markOf(story.url_key) })),
      ...missing.map(story => ({ story, mark: "missing" as const }))];
    const kept = [...marked].sort((a, b) => KEPT_FIRST.indexOf(a.mark) - KEPT_FIRST.indexOf(b.mark) || byTime(a.story, b.story))
      .slice(0, limits.reports).sort((a, b) => byTime(a.story, b.story));
    return {
      cluster_id: clusterId, name: names.cluster(clusterId),
      reports: kept.map(({ story, mark }) => report(story, mark)), reports_left_out: marked.length - kept.length,
    };
  }

  const alone = (story: ViewStory) => clusters.get(story.cluster_id)!.length === 1;
  const judgedKeys = [...partners.keys()].filter(key => storyOf.has(key) && alone(storyOf.get(key)!)).sort();
  const missedGroups = yesGroups(judgedKeys, partners).filter(group => group.length > 1)
    .map(group => group.map(key => storyOf.get(key)!).sort(byTime));

  return input.dates.map(date => {
    const listed = [...clusters].filter(([, members]) => members.length > 1 && members.some(story => story.day === date))
      .sort(([a, left], [b, right]) => right.length - left.length || a.localeCompare(b));
    return {
      date,
      clusters: listed.slice(0, limits.clusters).map(([id, members]) => markCluster(id, members)),
      clusters_left_out: Math.max(0, listed.length - limits.clusters),
      missed_groups: missedGroups.filter(group => group.some(story => story.day === date)).slice(0, limits.clusters)
        .map(group => group.map(story => report(story, "missing"))),
      stood_alone: [...clusters.values()].filter(members => members.length === 1 && members[0]!.day === date).length,
    };
  });
}
