/** What are the text, meaning and topic vectors of stories the tree already holds? */
import { documentText } from "./read-story-document";
import type { VectorClient } from "./call-vector-api";
import type { Story } from "./declare-topic-contracts";
import type { TreeStory } from "./declare-topic-tree";
import { StoryRowSchema, type StoryRow } from "./declare-tree-records";

export type StoryVectors = { text: string; meaning: number[]; topic: number[] };

/** One vector per text, or null for a text the encoder skipped. */
export type Encode = (texts: readonly string[]) => Promise<(number[] | null)[]>;

export type ReadTreeVectors = (stories: readonly Pick<TreeStory, "id" | "day">[]) => Promise<Map<string, StoryVectors>>;

/**
 * Meaning vectors come from the kept weeks of stories; an older story is read again from its published day and
 * embedded. A story found in neither is left out.
 */
export function createTreeVectorReader(input: {
  vectors: VectorClient;
  /** Named published days only. */
  readDays: (days: readonly string[]) => Promise<readonly Story[]>;
  encode: Encode;
  prefixes: { event: string; topic: string };
  /** False after a recipe change: stored vectors were made another way. */
  reuseStored: boolean;
}): ReadTreeVectors {
  return async stories => {
    const rows = new Map<string, StoryRow>();
    if (input.reuseStored) {
      for (const row of await input.vectors.read("stories", stories.map(story => story.id))) {
        const parsed = StoryRowSchema.parse(row);
        rows.set(parsed.story_id, parsed);
      }
    }
    const unread = stories.filter(story => !rows.has(story.id));
    const published = new Map<string, string>();
    if (unread.length > 0) {
      for (const story of await input.readDays([...new Set(unread.map(story => story.day))].sort())) {
        published.set(story.story_id, documentText(story));
      }
    }
    const texts = new Map(stories.flatMap(story => {
      const text = rows.get(story.id)?.text ?? published.get(story.id);
      return text === undefined ? [] : [[story.id, text] as const];
    }));
    const fresh = [...texts].filter(([id]) => !rows.has(id));
    const meanings = await input.encode(fresh.map(([, text]) => input.prefixes.event + text));
    const topics = await input.encode([...texts.values()].map(text => input.prefixes.topic + text));
    const embedded = new Map(fresh.map(([id], index) => [id, meanings[index]]));
    const result = new Map<string, StoryVectors>();
    [...texts].forEach(([id, text], index) => {
      const meaning = rows.get(id)?.meaning ?? embedded.get(id);
      const topic = topics[index];
      if (meaning && topic) result.set(id, { text, meaning, topic });
    });
    return result;
  };
}
