/** Does the TypeScript topic fit hold its method: parity pinned to reference values, and a repeatable fit? */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { clusterStoryVectors } from "../src/cluster-story-vectors";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { fitStoryTopics } from "../src/fit-story-topics";
import { rankRepresentativeStories } from "../src/pick-representative-stories";
import { selectDiverse } from "../src/pick-topic-keywords";
import { scoreDensityValidity, scoreSilhouette } from "../src/score-cluster-density";
import { scoreCoherence } from "../src/score-coherence";
import { createTermSplitter } from "../src/split-story-terms";
import { topTerms, weighClassTerms } from "../src/weigh-class-terms";

const root = join(import.meta.dir, "../../..");
const settings = await loadTrackTopicsSettings(root);
const signal = new AbortController().signal;

// A stand-in for the text encoder: deterministic vectors at the only boundary the fit calls out to.
const hashVector = (text: string) => {
  const bytes = createHash("shake256", { outputLength: 768 }).update(text).digest();
  return Array.from(bytes, byte => byte / 255 - 0.5);
};

const themes = ["flood river dam water rescue", "chip factory semiconductor export tariff", "election vote ballot poll turnout"];
const stories = themes.flatMap((theme, t) => Array.from({ length: 40 }, (_, i) => {
  const centre = hashVector(theme);
  return { text: `${theme} report ${t}-${i}`, vector: hashVector(`${theme}-${i}`).map((noise, k) => centre[k]! + noise * 0.2) };
}));

test("a fit separates the themes, names them from their own stories and repeats itself", async () => {
  const tiny = { ...settings.topics, umap: { ...settings.topics.umap, n_neighbors: 10 },
    hdbscan: { ...settings.topics.hdbscan, min_cluster_size: 10 }, sweep: [{ min_cluster_size: 5, min_samples: 4 }] };
  let asked = 0;
  const fit = () => fitStoryTopics({
    documents: stories.map(story => story.text), vectors: stories.map(story => story.vector), settings: tiny, signal,
    embed: async texts => { asked += texts.length; return texts.map(hashVector); },
  });
  const first = await fit();
  expect(new Set(first.topics)).toEqual(new Set([0, 1, 2]));
  expect(first.probabilities).toHaveLength(stories.length);
  expect(first.sweep.map(row => row.min_cluster_size)).toEqual([10, 5]);
  expect(asked).toBeGreaterThan(0);
  for (const [topic, rows] of Object.entries(first.representatives)) {
    expect(rows).toHaveLength(settings.topics.keywords.topic_sentences);
    expect(rows.every(row => first.topics[row] === Number(topic))).toBe(true);
    expect(first.keywords[topic]!.map(([term]) => term)).not.toContain("");
  }
  expect(Object.values(first.scores).every(score => score !== null)).toBe(true);
  expect(await fit()).toEqual(first);
}, 120_000);

// Points with duplicates and two strays. Expected values: hdbscan 0.8.44, edges sorted stably.
const points = [[0, 0], [0, 1], [1, 0], [1, 1], [0.5, 0.5], [10, 10], [10, 11], [11, 10], [11, 11], [10.5, 10.4],
  [5, -5], [-7, 3], [10, 10], [10, 10]];

test("HDBSCAN gives the hdbscan package's labels and strengths, and all noise when nothing is large enough", () => {
  const eom = clusterStoryVectors(points, { min_cluster_size: 4, min_samples: 3, cluster_selection_method: "eom" });
  expect(eom.labels).toEqual([0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 1, 1]);
  const strengths = [1, 1, 1, 1, 1, 1, 0.6403124237433044, 0.6403124237433044, 0.6403124237433044, 1,
    0.14071950894605836, 0.12649110640673517, 1, 1];
  eom.probabilities.forEach((value, row) => expect(value).toBeCloseTo(strengths[row]!, 12));
  const noise = clusterStoryVectors(points, { min_cluster_size: 20, min_samples: 3, cluster_selection_method: "eom" });
  expect(noise).toEqual({ labels: points.map(() => -1), probabilities: points.map(() => 0), relative_validity: 0 });
});

test("the scores match scikit-learn, hdbscan's validity index and gensim's C_v", () => {
  const labels = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, -1, -1, 1, 1];
  expect(scoreSilhouette(points, labels)).toBeCloseTo(0.93589843671058, 12);
  expect(scoreDensityValidity(points, labels)).toBeCloseTo(0.7910610708714275, 12);
  // The first story is longer than one window, where gensim drops a word that leaves it.
  const story = [...Array.from({ length: 50 }, () => ["flood", "dam", "rescue"]).flat(), "vote", "poll"];
  const texts = [story, ["flood", "dam", "water"], ["vote", "poll", "turnout"], ["dam", "rescue", "vote"], ["turnout"]];
  expect(scoreCoherence(texts, [["flood", "dam", "rescue"], ["vote", "poll", "turnout", "absent"]]))
    .toBeCloseTo(0.6659067662639162, 12);
});

test("terms are cut as the vectorizer cuts them, in reading order, stop words leaving before n-grams form", () => {
  const split = createTermSplitter(settings.topics.vectorizer);
  expect(split("The U.S.-led talks: a state-of-the-art A.I. deal, 2026!")).toEqual([
    "led", "led talks", "led talks state-of-the-art", "talks", "talks state-of-the-art", "talks state-of-the-art deal",
    "state-of-the-art", "state-of-the-art deal", "state-of-the-art deal 2026", "deal", "deal 2026", "2026"]);
  expect(split("Caf\u00e9 na\u00efve fa\u00e7ade_1 I a x").filter(term => !term.includes(" ")))
    .toEqual(["caf\u00e9", "na\u00efve", "fa\u00e7ade_1"]);
});

test("class TF-IDF weighs as BERTopic does, and only positive weights become candidate words", () => {
  const terms = ["alpha", "bravo", "charlie", "delta"];
  const counted = [[4, 1, 0, 2], [0, 3, 3, 0], [1, 0, 0, 5]];
  const weights = weighClassTerms({
    classTexts: counted.map(row => row.flatMap((count, at) => Array<string>(count).fill(terms[at]!)).join(" ")),
    vocabulary: terms, split: text => text.split(" "), weighting: settings.topics.ctfidf,
  });
  const expected = [[0.1823013794292328, 0.1669970833733635, 0, -0.03687824103341387],
    [0, 0.3124229352868247, 0.4901290717342736, 0], [0.09845399742024355, 0, 0, -0.06298158670076383]];
  weights.classes.forEach((row, at) => expected[at]!.forEach((value, term) => expect(row.get(term) ?? 0).toBeCloseTo(value, 12)));
  expect(topTerms(weights.classes[0]!, terms, 4)).toEqual(["alpha", "bravo", "", ""]);
});

test("a faded event weighs less in its topic's words", () => {
  const terms = ["alpha", "bravo"];
  const weights = weighClassTerms({
    classTexts: [[{ text: "alpha alpha", weight: 0.1 }, { text: "bravo", weight: 1 }]],
    vocabulary: terms, split: text => text.split(" "), weighting: settings.topics.ctfidf,
  });
  expect(topTerms(weights.classes[0]!, terms, 1)).toEqual(["bravo"]);
});

test("representative stories are drawn as NumPy's seeded generator draws them", () => {
  // RandomState(42).choice(7, 4) is [6, 3, 4, 6], so only those three stories are compared.
  const documents = ["zero", "one", "two", "three", "four", "five", "six"];
  const weights: Record<string, number> = { three: 0.2, four: 0.9, six: 0.5 };
  const ranked = rankRepresentativeStories({
    documents, topics: documents.map(() => 0), classes: new Map([[0, new Map([[0, 1]])]]),
    weigh: text => new Map([[0, weights[text] ?? 1], [1, 1 - (weights[text] ?? 1)]]), sample: 4, seed: 42,
  });
  expect(ranked.get(0)).toEqual([4, 6, 3]);
});

test("maximal marginal relevance passes over a near copy of a chosen word", () => {
  expect(selectDiverse([1, 0], [[1, 0], [0.99, 0.01], [0.6, 0.8]], 0.7, 2)).toEqual([0, 2]);
});
