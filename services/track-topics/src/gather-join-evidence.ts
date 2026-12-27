/** What words, names, places and action days do an arriving story cluster and a candidate event hold? */
import type { Name } from "./count-shared-names";
import { listFactPlaces, spanActionDays } from "./read-fact-spans";
import type { ReadStoryNotes } from "./read-story-notes";
import type { ArrivingSide, EventSide, JoinSide } from "./measure-join-features";
import type { RecentContribution } from "./declare-tree-records";
import { createTermSplitter } from "./split-story-terms";
import { buildVocabulary, weighClassTerms } from "./weigh-class-terms";
import type { NameRarity } from "./weigh-shared-entities";

/** A name is one term beside the words, so "new york" is not only "new" and "york". */
const nameTerm = (name: Name) => `name_${name[0]!.replace(/[^\p{L}\p{N}]+/gu, "_")}`;

const document = (texts: readonly string[], names: readonly Name[]) => [...texts, ...names.map(nameTerm)].join(" ");

export type EvidenceStory = { id: string; text: string; names: readonly Name[] };

export type JoinEvidence = {
  rarity: NameRarity;
  ofCluster: (stories: readonly EvidenceStory[], centroid: readonly number[], firstAt: number) => Promise<ArrivingSide>;
  /** The founding story and newest contributions speak for the event. */
  ofEvent: (event: {
    founder_story_id: string; recent: readonly RecentContribution[]; names: readonly (readonly [string, number])[];
    last_report_at: string;
  }, vectors: { sum: readonly number[]; count: number }, tauDays: number) => Promise<EventSide>;
};

/** A text's words and names, weighed by how often the compared stories use each. */
export type TermWeigher = ReturnType<typeof weighClassTerms>["weigh"];

/** TF-IDF with each story as one class, weighed by the topic vectorizer's class TF-IDF. */
export function weighStoryTerms(corpus: readonly EvidenceStory[], tokenPattern: string): TermWeigher {
  const split = createTermSplitter({ token_pattern: tokenPattern, ngram_min: 1, ngram_max: 1 });
  const documents = corpus.map(story => document([story.text], story.names));
  return weighClassTerms({
    classTexts: documents, vocabulary: buildVocabulary(documents, split, 1), split,
    weighting: { bm25_weighting: false, reduce_frequent_words: false },
  }).weigh;
}

export function createJoinEvidence(input: {
  weigh: TermWeigher;
  /** How rare a shared name is among the story clusters. */
  rarity: NameRarity;
  notes: ReadStoryNotes;
}): JoinEvidence {
  const { weigh } = input;

  const side = async (ids: readonly string[], texts: readonly string[], names: readonly Name[]): Promise<JoinSide> => {
    const notes = [...(await input.notes(ids)).values()];
    const facts = notes.map(note => note.facts);
    return {
      names, terms: weigh(document([...texts, ...notes.flatMap(note => note.text ?? [])], names)),
      places: listFactPlaces(facts), period: spanActionDays(facts),
    };
  };

  return {
    rarity: input.rarity,
    async ofCluster(stories, centroid, firstAt) {
      const names = stories.flatMap(story => story.names);
      const notes = [...(await input.notes(stories.map(story => story.id))).values()];
      const facts = notes.map(note => note.facts);
      return {
        names, terms: weigh(document(stories.map(story => story.text), names)),
        places: listFactPlaces(facts), period: spanActionDays(facts), centroid, first_at: firstAt,
      };
    },
    async ofEvent(event, vectors, tauDays) {
      const ids = [...new Set([event.founder_story_id, ...event.recent.map(entry => entry.story_id)])];
      return {
        ...await side(ids, [], event.names.map(([name]) => [name])),
        sum: vectors.sum, count: vectors.count, last_report_at: Date.parse(event.last_report_at), tau_days: tauDays,
      };
    },
  };
}
