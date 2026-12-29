/** What does one frozen window hold: its published stories as story clusters, and its answered questions? */
import type { TopicTreeCasesRow, TopicTreeVerdictsRow } from "@idhazh/common-contracts";
import type { CaseTree } from "./declare-case-tree";
import type { Story } from "./declare-topic-contracts";
import type { KeptStoryFacts } from "./keep-story-facts";
import { listAnsweredCases, type AnsweredCase } from "./read-judged-cases";
import { listStoryGroups, storyKey, type Encode, type FrozenGroups } from "./replay-tree-setting";
import type { TreeLabels } from "./score-reference-groups";

export type ReplaySet = FrozenGroups & { window: "tune" | "holdout"; answered: AnsweredCase[] };

export async function freezeReplaySet(input: {
  window: "tune" | "holdout";
  days: { from: string; to: string };
  readStories: (days: { from: string; to: string }) => Promise<Story[]>;
  encode: Encode;
  prefixes: { topic: string; event: string };
  cases: readonly TopicTreeCasesRow[];
  answers: ReadonlyMap<string, TopicTreeVerdictsRow>;
  /** The facts the run kept of the frozen stories. */
  facts?: readonly KeptStoryFacts[];
}): Promise<ReplaySet> {
  const stories = await input.readStories(input.days);
  const facts = new Map((input.facts ?? []).map(one => [one.story_key, one]));
  const grouped = await listStoryGroups(stories, input.encode, input.prefixes);
  const held = new Set(grouped.groups.flatMap(group => group.stories.map(storyKey)));
  return {
    window: input.window,
    ...grouped,
    factsOf: storyId => facts.get(storyId),
    // A case drawn before the window moved asks about stories this set does not hold.
    answered: listAnsweredCases(input.cases, input.answers, input.window)
      .filter(one => one.judged.subjects.every(subject => held.has(subject.story_key))),
  };
}

/** Where one replayed tree puts each story, by the key the judge knows it by. */
export function labelsOfTree(tree: CaseTree): TreeLabels {
  const groupOf = new Map([...tree.groups.values()].flatMap(group =>
    group.stories.map(story => [storyKey(story), group.group_id] as const)));
  return {
    cluster: key => groupOf.get(key),
    event: key => tree.eventOfGroup.get(groupOf.get(key) ?? ""),
  };
}
