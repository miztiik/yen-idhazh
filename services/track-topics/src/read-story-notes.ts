/** Which text and story facts does the run, or the kept weeks of stories, hold for each story? */
import type { VectorClient } from "./call-vector-api";
import type { StoredStoryFacts } from "./declare-stored-facts";
import { StoryRowSchema } from "./declare-tree-records";

export type StoryNotes = { text: string | null; facts: StoredStoryFacts | null };
export type ReadStoryNotes = (ids: readonly string[]) => Promise<Map<string, StoryNotes>>;

/** Each story is read once; the run's own notes win over stored rows. */
export function createStoryNotesReader(
  vectors: Pick<VectorClient, "read">, held: ReadonlyMap<string, StoryNotes>,
): ReadStoryNotes {
  const notes = new Map(held);
  return async ids => {
    const unread = ids.filter(id => !notes.has(id));
    if (unread.length > 0) {
      for (const row of await vectors.read("stories", unread)) {
        const { story_id, text, facts } = StoryRowSchema.parse(row);
        notes.set(story_id, { text, facts });
      }
    }
    // A story older than the kept weeks has neither.
    for (const id of unread) if (!notes.has(id)) notes.set(id, { text: null, facts: null });
    return new Map(ids.map(id => [id, notes.get(id)!]));
  };
}
