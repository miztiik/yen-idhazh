/** Which topics do these stories form, with their words, most representative stories and scores? */
import { clusterStoryVectors, type Clustering, type HdbscanParams } from "./cluster-story-vectors";
import type { SweepRow } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { rankRepresentativeStories } from "./pick-representative-stories";
import { pickTopicKeywords, type Keyword } from "./pick-topic-keywords";
import { reduceStoryVectors } from "./reduce-story-vectors";
import { scoreDensityValidity, scoreSilhouette } from "./score-cluster-density";
import { scoreCoherence } from "./score-coherence";
import { createTermSplitter } from "./split-story-terms";
import { buildVocabulary, topTerms, weighClassTerms } from "./weigh-class-terms";

export type TopicFit = {
  /** Per story: -1 for no topic, else numbered from 0, the largest topic first. */
  topics: number[];
  probabilities: number[];
  keywords: Record<string, Keyword[]>;
  /** Per topic, the rows of its most representative stories, the closest first. */
  representatives: Record<string, number[]>;
  scores: { silhouette: number | null; dbcv: number | null; coherence_cv: number | null };
  sweep: SweepRow[];
};

export type FitInput = {
  documents: readonly string[];
  vectors: readonly (readonly number[])[];
  settings: TrackTopicsSettings["topics"];
  embed(texts: string[]): Promise<number[][]>;
  signal: AbortSignal;
  /** How much each document counts towards its topic's words; every document counts once when omitted. */
  weights?: readonly number[] | undefined;
};

export async function fitStoryTopics(input: FitInput): Promise<TopicFit> {
  if (input.documents.length !== input.vectors.length) throw new Error("Every topic document needs one vector");
  const reduced = await reduceStoryVectors(input.vectors, input.settings.umap, input.signal);
  return fitProjectedTopics({ ...input, reduced });
}

function countByLabel(labels: readonly number[]): Map<number, number> {
  const sizes = new Map<number, number>();
  for (const label of labels) if (label >= 0) sizes.set(label, (sizes.get(label) ?? 0) + 1);
  return sizes;
}

function describeClustering(
  { labels, relative_validity }: Clustering, params: Pick<HdbscanParams, "min_cluster_size" | "min_samples">,
): SweepRow {
  const sizes = countByLabel(labels);
  return {
    min_cluster_size: params.min_cluster_size,
    min_samples: params.min_samples,
    topics: sizes.size,
    outlier_share: labels.filter(label => label < 0).length / labels.length,
    largest_share: Math.max(0, ...sizes.values()) / labels.length,
    relative_validity: Number.isFinite(relative_validity) ? relative_validity : null,
  };
}

/** The topics one projection of the stories holds: HDBSCAN, then BERTopic's words and representatives. */
export async function fitProjectedTopics(input: FitInput & { reduced: readonly (readonly number[])[] }): Promise<TopicFit> {
  const { documents, settings, reduced, signal } = input;
  const { keywords: words } = settings;
  const main = clusterStoryVectors(reduced, settings.hdbscan);
  const sweep = [describeClustering(main, settings.hdbscan), ...settings.sweep.map(params =>
    describeClustering(clusterStoryVectors(reduced, { ...settings.hdbscan, ...params }), params))];
  signal.throwIfAborted();

  // Largest topic first; equal sizes keep the order their first story appears.
  const rank = new Map([...countByLabel(main.labels)].sort((a, b) => b[1] - a[1]).map(([label], at) => [label, at]));
  const topics = main.labels.map(label => label < 0 ? -1 : rank.get(label)!);
  const order = [...new Set(topics)].sort((a, b) => a - b);
  const split = createTermSplitter(settings.vectorizer);
  const vocabulary = buildVocabulary(documents, split, settings.vectorizer.min_df);
  if (vocabulary.length === 0) throw new Error("No term is held by enough stories to name a topic");
  const weights = weighClassTerms({
    classTexts: order.map(topic => {
      const rows = documents.flatMap((_, row) => topics[row] === topic ? [row] : []);
      return input.weights === undefined ? rows.map(row => documents[row]!).join(" ")
        : rows.map(row => ({ text: documents[row]!, weight: input.weights![row]! }));
    }),
    vocabulary, split, weighting: settings.ctfidf,
  });
  const classes = new Map(order.map((topic, at) => [topic, weights.classes[at]!]));
  const ranked = rankRepresentativeStories({
    documents, topics, classes, weigh: weights.weigh, sample: words.sample_docs, seed: words.sample_seed,
  });
  // Stories with identical text count as one, the last of them.
  const rowOf = new Map(documents.map((document, row) => [document, row]));
  const closest = (topic: number, count: number) =>
    ranked.get(topic)!.slice(0, count).map(row => rowOf.get(documents[row]!)!);
  const named = order.filter(topic => topic >= 0);
  signal.throwIfAborted();
  const picked = await pickTopicKeywords({
    candidates: new Map(named.map(topic => [topic, topTerms(classes.get(topic)!, vocabulary, words.candidates)])),
    representatives: new Map(named.map(topic =>
      [topic, closest(topic, words.representative_docs).map(row => input.vectors[row]!)])),
    topN: words.top_n, diversity: words.mmr_diversity, embed: input.embed,
  });
  const keywords = Object.fromEntries(named.map(topic =>
    [String(topic), picked.get(topic)!.filter(([term]) => term !== "")]));

  signal.throwIfAborted();
  return {
    topics,
    probabilities: main.probabilities,
    keywords,
    representatives: Object.fromEntries(named.map(topic => [String(topic), closest(topic, words.topic_sentences)])),
    scores: {
      silhouette: scoreSilhouette(reduced, main.labels),
      dbcv: scoreDensityValidity(reduced, main.labels),
      coherence_cv: scoreCoherence(
        documents.map(split), Object.values(keywords).map(pairs => pairs.map(([term]) => term))),
    },
    sweep,
  };
}
