/** Which topics name one subject: each the other's nearest centre, sharing most of their heaviest names? */
import { cosine } from "./compare-vectors";
import { countSharedNames } from "./count-shared-names";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { buildVocabulary, weighClassTerms } from "./weigh-class-terms";

/** Each name of a topic's events and how many of their reports use it. */
export type NameCounts = readonly (readonly [name: string, count: number])[];

/** Each group's heaviest names by class TF-IDF, so names every topic uses drop out. */
export function weighTopicNames(
  groups: readonly NameCounts[], count: number, weighting: TrackTopicsSettings["topics"]["ctfidf"],
): { term: string; score: number }[][] {
  const split = (text: string) => text.split("\n").filter(Boolean);
  const classTexts = groups.map(names => names.flatMap(([name, times]) => Array<string>(times).fill(name)).join("\n"));
  const vocabulary = buildVocabulary(classTexts, split, 1);
  if (vocabulary.length === 0) return groups.map(() => []);
  const { classes } = weighClassTerms({ classTexts, vocabulary, split, weighting });
  return classes.map(row => [...row].filter(([, weight]) => weight > 0).sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, count).map(([index, score]) => ({ term: vocabulary[index]!, score })));
}

/** Pairs of topics that are each other's nearest and share at least `shared` of their heaviest names. */
export function findDuplicateTopics(
  topics: readonly { id: string; centroid: readonly number[]; terms: readonly string[] }[], shared: number,
): [string, string][] {
  const ordered = [...topics].sort((a, b) => a.id.localeCompare(b.id));
  const nearest = new Map(ordered.map(topic => {
    let best: string | null = null, score = -2;
    for (const other of ordered) {
      const similarity = other === topic ? -2 : cosine(topic.centroid, other.centroid);
      if (similarity > score) [best, score] = [other.id, similarity];
    }
    return [topic.id, best];
  }));
  const byId = new Map(ordered.map(topic => [topic.id, topic]));
  return ordered.flatMap((topic): [string, string][] => {
    const other = nearest.get(topic.id);
    if (other === null || other === undefined || other < topic.id || nearest.get(other) !== topic.id) return [];
    const names = (terms: readonly string[]) => terms.map(term => [term]);
    return countSharedNames(names(topic.terms), names(byId.get(other)!.terms)) >= shared ? [[topic.id, other]] : [];
  });
}
