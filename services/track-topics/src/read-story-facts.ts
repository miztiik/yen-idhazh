/** Which facts do the story-facts artifacts not yet folded into the topic state give each story? */
import { STORY_FACTS_FILENAME, StoryFactsSchema, type StoryFacts } from "@idhazh/common-contracts";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { FactArtifactSource } from "./call-fact-artifacts";

// The snapshot manifest holds at most this many consumed artifact IDs.
const MAX_CONSUMED = 10_000;

export type FoldedFacts = {
  /** Story ID -> its facts from the newest artifact that holds it. */
  facts: Map<string, StoryFacts>;
  /** Artifacts folded in that GitHub still lists. */
  consumed: number[];
};

function parseLines(text: string, facts: Map<string, StoryFacts>): number {
  let refused = 0;
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      refused++;
      continue;
    }
    const parsed = StoryFactsSchema.safeParse(value);
    if (parsed.success) facts.set(parsed.data.story_key, parsed.data);
    else refused++;
  }
  return refused;
}

/** A failed download or a broken line costs only those facts; the story then uses the event-anchor extractor. */
export async function readStoryFacts(input: {
  source: FactArtifactSource;
  consumed: readonly number[];
  directory: string;
  since: string;
  signal: AbortSignal;
  log: (message: string) => void;
}): Promise<FoldedFacts> {
  const { source, signal, log } = input;
  const listed = await source.list(input.since, signal);
  const before = new Set(input.consumed);
  const facts = new Map<string, StoryFacts>();
  const folded = new Set(listed.map(artifact => artifact.id).filter(id => before.has(id)));
  const fresh = listed.filter(artifact => !before.has(artifact.id))
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
  for (const artifact of fresh) {
    signal.throwIfAborted();
    const directory = join(input.directory, String(artifact.id));
    let text: string;
    try {
      await source.download(artifact, directory, signal);
      text = await readFile(join(directory, STORY_FACTS_FILENAME), "utf8");
    } catch (error) {
      signal.throwIfAborted();
      log(`Story facts artifact ${artifact.id} could not be read (${error instanceof Error ? error.name : "unknown"})`);
      continue;
    }
    const refused = parseLines(text, facts);
    if (refused > 0) log(`Story facts artifact ${artifact.id} held ${refused} unreadable lines`);
    folded.add(artifact.id);
  }
  return { facts, consumed: [...folded].sort((a, b) => a - b).slice(-MAX_CONSUMED) };
}
