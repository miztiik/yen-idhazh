/** What does a dormant event's signature hold, so a later report can find it: which names, words and founder? */
import type { VectorClient } from "./call-vector-api";
import type { Story } from "./declare-topic-contracts";
import { storiesOfEvent, type TopicTree, type TreeEvent, type TreeStory } from "./declare-topic-tree";
import { SignatureRowSchema, StoryRowSchema, type SignatureRow } from "./declare-tree-records";
import type { TreeSettings } from "./declare-tree-settings";
import { documentText } from "./read-story-document";
import { createTermSplitter, type SplitTerms } from "./split-story-terms";

/** Single words as the vectorizer cuts them, stop words dropped. */
export const createWordSplitter = (tokenPattern: string): SplitTerms =>
  createTermSplitter({ token_pattern: tokenPattern, ngram_min: 1, ngram_max: 1 });

/** The most frequent words of the texts, ties alphabetical. */
export function listTopWords(texts: readonly string[], split: SplitTerms, limit: number): string[] {
  const counts = new Map<string, number>();
  for (const text of texts) for (const word of split(text)) counts.set(word, (counts.get(word) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([word]) => word);
}

/** Each story's embedded text, from the kept weeks or else read again from its published day. */
export async function readStoryTexts(input: {
  vectors: Pick<VectorClient, "read">;
  readDays: (days: readonly string[]) => Promise<readonly Story[]>;
  stories: readonly TreeStory[];
}): Promise<Map<string, string>> {
  const texts = new Map((await input.vectors.read("stories", input.stories.map(story => story.id))).map(row => {
    const { story_id, text } = StoryRowSchema.parse(row);
    return [story_id, text];
  }));
  const older = input.stories.filter(story => !texts.has(story.id));
  if (older.length === 0) return texts;
  const days = [...new Set(older.map(story => story.day))].sort();
  const published = new Map((await input.readDays(days)).map(story => [story.story_id, documentText(story)]));
  for (const story of older) {
    const text = published.get(story.id);
    if (text !== undefined) texts.set(story.id, text);
  }
  return texts;
}

/** The founding story, or the event's oldest one when the founder left without its day being kept. */
function founderOf(tree: TopicTree, event: TreeEvent): { story_id: string; day: string } {
  const founder = tree.stories.get(event.founder_story_id);
  if (founder !== undefined) return { story_id: founder.id, day: founder.day };
  if (event.founder_day !== undefined) return { story_id: event.founder_story_id, day: event.founder_day };
  const oldest = storiesOfEvent(tree, event.id)[0];
  return oldest === undefined
    ? { story_id: event.founder_story_id, day: event.created_at.slice(0, 10) }
    : { story_id: oldest.id, day: oldest.day };
}

/** Names and words only, never a sentence of an article: the snapshot is public. */
export async function writeEventSignatures(input: {
  tree: TopicTree;
  events: readonly TreeEvent[];
  month: string;
  vectors: Pick<VectorClient, "read" | "upsert">;
  readDays: (days: readonly string[]) => Promise<readonly Story[]>;
  split: SplitTerms;
  settings: Pick<TreeSettings, "signature_names" | "signature_terms">;
}): Promise<void> {
  const { tree, events, split, settings } = input;
  const counted = new Map(events.map(event => [event.id, storiesOfEvent(tree, event.id).filter(story => story.contributes)]));
  const texts = await readStoryTexts({ ...input, stories: [...counted.values()].flat() });
  const rows: SignatureRow[] = events.map(event => {
    const founder = founderOf(tree, event);
    const names = event.names.slice(0, settings.signature_names).map(([name]) => name);
    const words = listTopWords(
      counted.get(event.id)!.flatMap(story => texts.get(story.id) ?? []), split, settings.signature_terms);
    return SignatureRowSchema.parse({
      event_id: event.id, cold_month: input.month, founder_story_id: founder.story_id, founder_day: founder.day,
      text: [...new Set([...names, ...words])].join(" "),
    });
  });
  const refused = await input.vectors.upsert("signatures", "event_id", rows);
  if (refused.length > 0) throw new Error(`store-vectors refused ${refused.length} signature rows: ${refused[0]!.code}`);
}
