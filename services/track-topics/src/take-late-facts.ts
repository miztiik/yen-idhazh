/** What do stories the tree already holds gain when their facts arrive after them? */
import type { StoryFacts } from "@idhazh/common-contracts";
import type { VectorClient } from "./call-vector-api";
import { mergeNames, sameName } from "./count-shared-names";
import type { StoryNameRule } from "./declare-fact-settings";
import type { Story } from "./declare-topic-contracts";
import type { TopicTree } from "./declare-topic-tree";
import { StoryRowSchema } from "./declare-tree-records";
import type { RunVectors } from "./hold-run-vectors";
import { addStoryNames } from "./keep-event-vectors";
import type { KeptStoryFacts } from "./keep-story-facts";
import { listStoryNames } from "./list-story-names";

/** Adds the facts names to each such story and its event, and returns its row to store again with the kept facts. */
export async function takeLateFacts(input: {
  tree: TopicTree;
  stories: readonly Story[];
  facts: ReadonlyMap<string, StoryFacts>;
  /** What a row may keep of each story's facts; empty without a name rule. */
  kept: ReadonlyMap<string, KeptStoryFacts>;
  rule: StoryNameRule | null;
  vectors: Pick<VectorClient, "read">;
  run: RunVectors;
}): Promise<object[]> {
  const { tree, run, rule } = input;
  const held = input.stories.filter(story => tree.stories.has(story.story_id) && input.kept.has(story.story_id));
  for (const story of held) {
    const node = tree.stories.get(story.story_id)!;
    const names = mergeNames([...node.names, ...listStoryNames(story, input.facts.get(node.id), rule)])
      .slice(0, 40).map(name => name.slice(0, 20));
    const added = names.filter(name => !node.names.some(old => sameName(old, name)));
    if (added.length === 0) continue;
    node.names = names;
    const event = tree.events.get(tree.clusters.get(node.cluster_id)!.event_id)!;
    if (await run.holds(event.id)) {
      run.setEvent(tree, event.id, addStoryNames(await run.memoryOf(tree, event.id), node, added));
    }
  }
  if (held.length === 0) return [];
  // Rows older than the kept weeks are gone, and a row holding facts already keeps them.
  return (await input.vectors.read("stories", held.map(story => story.story_id)))
    .map(row => StoryRowSchema.parse(row))
    .filter(row => row.facts === null)
    .map(({ revision: _revision, ...row }) => ({ ...row, facts: input.kept.get(row.story_id)! }));
}
