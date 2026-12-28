/** What text does the run, or the kept weeks of stories, hold for each story? */
import type { VectorClient } from "./call-vector-api";
import { StoryRowSchema } from "./declare-tree-records";

export type ReadStoryTexts = (ids: readonly string[]) => Promise<Map<string, string | null>>;

/** Each story is read once; the run's own texts win over stored rows. */
export function createStoryTextsReader(
  vectors: Pick<VectorClient, "read">, held: ReadonlyMap<string, string>,
): ReadStoryTexts {
  const texts = new Map<string, string | null>(held);
  return async ids => {
    const unread = ids.filter(id => !texts.has(id));
    if (unread.length > 0) {
      for (const row of await vectors.read("stories", unread)) {
        const { story_id, text } = StoryRowSchema.parse(row);
        texts.set(story_id, text);
      }
    }
    // A story older than the kept weeks has none.
    for (const id of unread) if (!texts.has(id)) texts.set(id, null);
    return new Map(ids.map(id => [id, texts.get(id)!]));
  };
}
