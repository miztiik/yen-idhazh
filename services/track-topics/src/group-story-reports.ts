/** Which stories report one story, according to the links their published days recorded? */
import type { Story } from "./declare-topic-contracts";

export function groupStoryReports(stories: readonly Story[]): Story[][] {
  const parent = new Map(stories.map(story => [story.story_id, story.story_id]));
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    parent.set(id, root);
    return root;
  };
  const union = (left: string, right: string) => {
    if (!parent.has(right)) return;
    const [a, b] = [find(left), find(right)];
    if (a !== b) parent.set(b, a);
  };
  for (const story of stories) {
    if (story.same_story_as !== null) union(story.story_id, story.same_story_as);
    for (const earlier of story.ran_earlier) union(story.story_id, earlier);
  }
  const groups = new Map<string, Story[]>();
  for (const story of stories) {
    const root = find(story.story_id);
    const group = groups.get(root);
    if (group === undefined) groups.set(root, [story]);
    else group.push(story);
  }
  return [...groups.values()];
}
