/** How does a job's link take the digest runs' story facts, and which artifacts does it then count as consumed? */
import { join } from "node:path";
import type { StoryFacts } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { createGhRun } from "./call-github-cli";
import { loadTopicFactSettings } from "./declare-fact-settings";
import type { Story } from "./declare-topic-contracts";
import { gatherStoryFacts, type GatheredFacts } from "./gather-story-facts";
import type { LoadedTree } from "./update-tree-snapshot";

/** persist-state holds no more consumed artifacts than this. */
const MAX_CONSUMED = 10_000;

export type FactGatherer = (loaded: LoadedTree, now: Date) => Promise<GatheredFacts>;

/** Null without a repository to read from, as on a developer machine. */
export async function openFactGatherer(input: {
  root: string; out: string; signal: AbortSignal; repository: string | undefined; log: (message: string) => void;
}): Promise<FactGatherer | null> {
  const settings = await loadTopicFactSettings(input.root);
  const { repository } = input;
  if (settings.workflows.length === 0) return null;
  if (repository === undefined) {
    input.log("No GITHUB_REPOSITORY, so no story facts are read");
    return null;
  }
  const run = createGhRun(settings.gh_timeout_seconds * 1000, input.signal);
  return (loaded, now) => gatherStoryFacts({
    run, repository, settings, directory: join(input.root, input.out, "story-facts"),
    consumed: loaded.consumed_facts, publishedAt: loaded.published_at, now,
  });
}

/** The earlier consumed artifacts still listed, and each read one whose stories the tree now holds. */
export function listConsumedFacts(
  previous: readonly number[], gathered: GatheredFacts, taken: readonly string[],
): number[] {
  const held = new Set(taken);
  const listed = new Set(gathered.listed);
  const kept = gathered.complete ? previous.filter(id => listed.has(id)) : previous;
  const took = [...gathered.artifacts]
    .filter(([, stories]) => stories.length === 0 || stories.some(id => held.has(id))).map(([id]) => id);
  return [...new Set([...kept, ...took])].sort((a, b) => a - b).slice(-MAX_CONSUMED);
}

export async function linkWithFacts<Linked extends { facts_taken: readonly string[] }>(input: {
  gather: FactGatherer | null;
  loaded: LoadedTree;
  stories: readonly Story[];
  now: Date;
  log: (message: string) => void;
  link: (facts: StoryFacts[]) => Promise<Linked>;
}): Promise<Linked & { consumed_facts?: number[] }> {
  const gathered = input.gather === null ? null : await input.gather(input.loaded, input.now);
  if (gathered === null) return input.link([]);
  const window = new Set(input.stories.map(story => story.story_id));
  const linked = await input.link([...gathered.stories.values()].filter(one => window.has(one.story_key)));
  const { artifacts, rejected, failed, complete } = gathered;
  input.log(JSON.stringify({ story_facts: {
    artifacts: artifacts.size, stories: gathered.stories.size, taken: linked.facts_taken.length, rejected, failed,
  } }));
  // Unread facts stay for a later run; headline and summary names join meanwhile.
  if (!complete || rejected > 0 || failed > 0) {
    writeLogLine("::warning title=Story facts::Some story facts were not read; a later run reads them again");
  }
  return { ...linked, consumed_facts: listConsumedFacts(input.loaded.consumed_facts, gathered, linked.facts_taken) };
}
