/** Which questions may the topic-tree judge be asked, and how is one answer spelled? */
import { z } from "zod";
import { SameEventVerdictSchema } from "../schemas/similarity-judge-evaluation.schema";

export const TreeJudgeTaskSchema = z.enum([
  "same_occurrence", "event_join", "odd_story", "odd_event", "duplicate_topic", "block_grouping", "relation",
  "name_coverage", "pill_check", "fact_check",
]);
export type TreeJudgeTask = z.infer<typeof TreeJudgeTaskSchema>;
export const TreeVerdictSchema = SameEventVerdictSchema;

/**
 * Where a subject sits in its question. A role orders the prompt or keys the answer; the judge never sees it. A
 * name_coverage subject is `held_out` when its topic holds it and `foil` when it belongs to the nearest topic; a
 * pill_check asks about its `new_report` against other `member` reports of the hot topic or event, and a fact_check
 * whether its `member` reports support one answer about their event.
 */
export const TreeSubjectRoleSchema = z.enum([
  "first", "second", "new_report", "founder", "newest", "member", "intruder", "group_a", "group_b", "block",
  "held_out", "foil",
]);
export type TreeSubjectRole = z.infer<typeof TreeSubjectRoleSchema>;

export const isOddTask = (task: TreeJudgeTask) => task === "odd_story" || task === "odd_event";
export const isVerdictTask = (task: TreeJudgeTask) => !isOddTask(task) && task !== "block_grouping";

export type Grouping = { events: string[][]; occurrences: string[][] };

const byText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

/** The members of each group, groups in the order of their first member, so equal groupings read equal. */
export function canonicalGroups(groups: readonly (readonly string[])[]): string[][] {
  return groups.map(group => [...group].sort(byText)).sort((a, b) => byText(a[0] ?? "", b[0] ?? ""));
}

/** The keys that share a label, as canonical groups. */
export function groupByLabel(keys: readonly string[], labelOf: (key: string, index: number) => string): string[][] {
  const groups = new Map<string, string[]>();
  keys.forEach((key, index) => {
    const label = labelOf(key, index);
    groups.set(label, [...(groups.get(label) ?? []), key]);
  });
  return canonicalGroups([...groups.values()]);
}

const GroupsSchema = z.array(z.array(z.string().min(1)).min(1)).min(1);
const GroupingSchema = z.strictObject({ events: GroupsSchema, occurrences: GroupsSchema });

/** A block_grouping answer: the same keys grouped by event and by occurrence. */
export function encodeGrouping(grouping: Grouping): string {
  return JSON.stringify({
    events: canonicalGroups(grouping.events), occurrences: canonicalGroups(grouping.occurrences),
  });
}

export function parseGrouping(answer: string): Grouping {
  return GroupingSchema.parse(JSON.parse(answer));
}
