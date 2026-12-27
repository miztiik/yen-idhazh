/** What does one frozen window hold: its published stories as story clusters, and its answered questions? */
import type { TopicTreeCasesRow, TopicTreeVerdictsRow } from "@idhazh/common-contracts";
import type { Story } from "./declare-topic-contracts";
import { listAnsweredCases, type AnsweredCase } from "./read-judged-cases";
import { listStoryGroups, storyKey, type Encode, type ReplayedTree, type TreeGroup } from "./replay-tree-setting";
import type { TreeLabels } from "./score-reference-groups";

export type ReplaySet = { window: "tune" | "holdout"; groups: TreeGroup[]; answered: AnsweredCase[] };

export async function freezeReplaySet(input: {
  window: "tune" | "holdout";
  days: { from: string; to: string };
  readStories: (days: { from: string; to: string }) => Promise<Story[]>;
  encode: Encode;
  prefixes: { topic: string; event: string };
  cases: readonly TopicTreeCasesRow[];
  answers: ReadonlyMap<string, TopicTreeVerdictsRow>;
}): Promise<ReplaySet> {
  const stories = await input.readStories(input.days);
  return {
    window: input.window,
    groups: stories.length === 0 ? [] : await listStoryGroups(stories, input.encode, input.prefixes),
    answered: listAnsweredCases(input.cases, input.answers, input.window),
  };
}

/** Where one replayed tree puts each story, by the key the judge knows it by. */
export function labelsOfTree(tree: ReplayedTree): TreeLabels {
  const groupOf = new Map([...tree.groups.values()].flatMap(group =>
    group.stories.map(story => [storyKey(story), group.group_id] as const)));
  return {
    cluster: key => groupOf.get(key),
    event: key => tree.eventOfGroup.get(groupOf.get(key) ?? ""),
  };
}
