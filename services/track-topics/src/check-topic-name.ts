/** Is a topic name short, written in words its stories use, and held by no other topic? */
import { findsUnsupportedWords, FUNCTION_WORDS, plainWord, wordsIn } from "./check-generated-text";
import type { NameCheck, Story, Topic } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { keywordTitle } from "./label-story-topic";
import { stripPublisherName } from "./strip-publisher-name";

export type NameRefusal = Extract<NameCheck, "refused_title" | "unsupported_word" | "duplicate_name">;

type ClusterStories = { stories: readonly Pick<Story, "title" | "summary" | "source_name">[] };

/** What each story cluster says, without its publisher's own name. */
export const clusterTexts = (clusters: readonly ClusterStories[]) => clusters.map(cluster =>
  cluster.stories.map(story => stripPublisherName(`${story.title}. ${story.summary}`, story.source_name)));

/** Names holding the same content words are one name: "War in Ukraine" is "Ukraine War". */
export function nameKey(name: string): string {
  const words = wordsIn(name).filter(word => !FUNCTION_WORDS.has(word.toLowerCase()))
    .map(word => plainWord(word).replace(/(?<=..)s$/u, ""));
  return [...new Set(words)].sort().join(" ");
}

// Anything else may carry markup or an address; a dot may only close an initial, as in "U.S.".
const isPlainText = (name: string) => /^[\p{L}\p{M}\p{N} '\u2019&.-]+$/u.test(name)
  && !name.replace(/(?<![\p{L}\p{N}])\p{Lu}\./gu, "").includes(".");

export function createNameCheck(input: {
  /** The texts of each story cluster of the topic. */
  clusters: readonly (readonly string[])[];
  /** The names other topics hold. */
  taken: readonly string[];
  settings: Pick<TrackTopicsSettings["labels"], "name_words" | "word_support">;
}): (name: string) => "passed" | NameRefusal {
  const unsupported = findsUnsupportedWords(input.clusters, input.settings.word_support);
  const taken = new Set(input.taken.map(nameKey));
  return name => {
    const words = name.split(" ").filter(Boolean).length;
    if (words === 0 || words > input.settings.name_words || !isPlainText(name) || nameKey(name) === "") {
      return "refused_title";
    }
    if (unsupported(name)) return "unsupported_word";
    return taken.has(nameKey(name)) ? "duplicate_name" : "passed";
  };
}

/** A keyword title stands in until a topic has a name, so it is never one. */
export const holdsName = (topic: Pick<Topic, "label" | "label_reason" | "keywords">) =>
  topic.label_reason !== "not_labelled" && topic.label !== keywordTitle(topic.keywords.map(keyword => keyword.term));

/** Records whether each stored name passes; of two topics with one name, the larger keeps it. */
export function checkStoredNames(
  topics: readonly Pick<Topic, "topic_id" | "label" | "label_reason" | "keywords" | "story_count" | "label_check">[],
  clusters: ReadonlyMap<number, readonly ClusterStories[]>,
  settings: Pick<TrackTopicsSettings["labels"], "name_words" | "word_support">,
): void {
  const held: string[] = [];
  for (const topic of [...topics].sort((a, b) => b.story_count - a.story_count || a.topic_id - b.topic_id)) {
    if (!holdsName(topic)) {
      topic.label_check = "keywords_only";
      continue;
    }
    const check = createNameCheck({ clusters: clusterTexts(clusters.get(topic.topic_id) ?? []), taken: held, settings });
    topic.label_check = check(topic.label);
    if (topic.label_check === "passed") held.push(topic.label);
  }
}
