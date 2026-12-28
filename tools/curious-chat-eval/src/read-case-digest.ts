/** Which digest does one case's question search: its own stories, and the background beside them? */
import type { CaseStory, ChatCase } from "@idhazh/curious-chat/chat-cases";
import type { Embed } from "@idhazh/curious-chat/check-answer";
import type { DigestReader } from "@idhazh/curious-chat/gather-stories";

export interface CaseDigestParts {
  embed: Embed;
  /** Meaning hits below this similarity are dropped, as the site drops them. */
  floor: number;
  /** Vectors already computed, by item id, so background stories are embedded once a run. */
  vectors: Map<string, readonly number[]>;
}

const dot = (left: readonly number[], right: readonly number[]) =>
  left.reduce((sum, value, at) => sum + value * right[at]!, 0);

/**
 * A count is scored against its case's own stories, so it searches only those. An overview reads
 * leads, and a case's own stories are its day's leads.
 */
export async function readCaseDigest(
  one: ChatCase, background: readonly CaseStory[], { embed, floor, vectors }: CaseDigestParts,
): Promise<DigestReader> {
  const own = new Set(one.stories.map(story => story.item_id));
  const pool = one.kind === "count" ? one.stories
    : [...one.stories, ...background.filter(story => !own.has(story.item_id))];
  for (const story of pool) {
    if (!vectors.has(story.item_id)) vectors.set(story.item_id, await embed(`${story.title}. ${story.summary}`));
  }
  const entries = pool.map(({ date, item_id, title }) => ({ date, item_id, title }));
  return {
    async readWindow(window) {
      return {
        entries,
        async rankByMeaning(query) {
          const asked = await embed(query);
          return entries.filter(entry => entry.date >= window.from && entry.date <= window.to)
            .map(entry => ({ entry, score: dot(asked, vectors.get(entry.item_id)!) }))
            .filter(hit => hit.score >= floor)
            .sort((a, b) => b.score - a.score);
        },
        vectorOf: ({ item_id }) => vectors.get(item_id) ?? null,
      };
    },
    async readDay(date) {
      const items = pool.filter(story => story.date === date)
        .map(({ item_id, title, summary, source_name, published_at }) =>
          ({ item_id, title, summary, source_name, source_id: "case", published_at }));
      return {
        date, items,
        leads: items.filter(item => own.has(item.item_id)).map(({ item_id }) => ({ item_id })),
      };
    },
  };
}
