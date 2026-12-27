/** Keep frozen vectors in the snapshot, and try one topic clustering setting from filing to decision. */
import { afterAll, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { TopicTreeVerdictsRow, TreeSettingTrialsRow } from "@idhazh/common-contracts";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { loadQualitySettings } from "../src/declare-quality-settings";
import type { Story } from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { freezeReplaySet } from "../src/freeze-replay-set";
import { keepReplayVectors } from "../src/keep-replay-vectors";
import { loadMetricRegistry } from "../src/load-metric-registry";
import { replayTreeSetting, storyKey } from "../src/replay-tree-setting";
import { runTopicTrials, type FrozenWindow, type TopicTrialInput } from "../src/run-topic-trials";

const root = resolve(import.meta.dir, "../../..");
const scratch = join(root, `backend/var/topic-trial-test/${randomUUID()}`);
afterAll(() => rm(scratch, { recursive: true, force: true }));

const RECIPE: EncoderRecipe = {
  preset: "config/text-encoder/presets/example.json", event_prefix: "event: ", topic_prefix: "topic: ",
  dimensions: 4, precision: "float32",
};
const story = (date: string, title: string): Story => ({
  story_id: `${date}-${title.replaceAll(" ", "-")}`, date, published_at: `${date}T06:00:00Z`, source_id: "wire",
  source_name: "Wire", title, summary: title, url: `https://example.test/${date}/${title.replaceAll(" ", "-")}`,
  same_story_as: null, ran_earlier: [],
});

test("frozen vectors are encoded once, kept in the file and encoded again only for new texts or a new recipe", async () => {
  await mkdir(scratch, { recursive: true });
  const calls: string[][] = [];
  const cached = new Map<string, readonly number[]>();
  const encoder = {
    encode: async (texts: readonly string[]) => {
      calls.push([...texts]);
      return texts.map(text => [text.length / 100, 0.5, 0.25, 1]);
    },
    remember: async (texts: readonly string[], vectors: readonly (readonly number[])[]) => {
      texts.forEach((text, at) => cached.set(text, vectors[at]!));
    },
  };
  const keep = (stories: Story[], recipe = RECIPE) => keepReplayVectors({ directory: scratch, stories, recipe, encoder });
  const first = [story("2026-12-10", "quake hits"), story("2026-12-11", "cup final")];
  expect(await keep(first)).toEqual({ held: 2, encoded: 2, written: true });
  expect(calls.map(texts => texts.length)).toEqual([2, 2]);
  calls.length = 0;
  cached.clear();
  expect(await keep(first)).toEqual({ held: 2, encoded: 0, written: false });
  expect(calls.flat()).toEqual([]);
  // Every held vector reaches the encoder's cache under both prefixes, as the float32 the file holds.
  expect(cached.get("topic: quake hits. quake hits")).toEqual([Math.fround(0.29), 0.5, 0.25, 1]);
  expect(cached.size).toBe(4);
  expect(await keep([...first, story("2026-12-12", "vote")])).toEqual({ held: 3, encoded: 1, written: true });
  expect((await keep(first, { ...RECIPE, topic_prefix: "clusters: " })).encoded).toBe(2);
});

/** Two subjects of two themes each: a theme's topic vector sits near its subject's, its event vector on its own. */
const THEMES = [
  { name: "river flood", subject: 0 }, { name: "dam burst", subject: 0 },
  { name: "chip tariff", subject: 1 }, { name: "steel duty", subject: 1 },
];
const themeOf = (title: string) => THEMES.findIndex(theme => title.includes(theme.name));
const noise = (text: string, length: number) => {
  const bytes = createHash("sha512").update(text).digest();
  return Array.from({ length }, (_, axis) => bytes[axis]! / 255 - 0.5);
};
const vectorOf = (text: string) => {
  if (text.startsWith("event: ")) return noise(text, 64);
  const theme = themeOf(text);
  return noise(text, 6).map((value, axis) =>
    value * 0.1 + (axis === THEMES[theme]!.subject ? 1 : 0) + (axis === 2 + theme ? 0.6 : 0));
};
const reports = (first: number) => THEMES.flatMap((theme, at) => Array.from({ length: 8 }, (_, index) =>
  story(`2026-12-${first + (at + index) % 3}`, `${theme.name} report ${index}`)));

test("a topic trial is filed, asked, judged and adopted on a sure intruder gain", async () => {
  const loaded = await loadTrackTopicsSettings(root);
  const settings = {
    ...loaded,
    // The setting in force keeps each subject as one topic; the sweep's smaller clusters split them into themes.
    topics: {
      ...loaded.topics, umap: { ...loaded.topics.umap, n_neighbors: 20 },
      hdbscan: { ...loaded.topics.hdbscan, min_cluster_size: 12, min_samples: 2 },
      sweep: [{ min_cluster_size: 5, min_samples: 2 }],
    },
  };
  const committed = (await loadQualitySettings(root)).judged!;
  const judged = { ...committed, min_trial_cases: 6, topic_trial_duplicate_cases: 2, topic_trial_min_retention: 0,
    bootstrap: { resamples: 200, confidence: 0.95 } };
  const stories = [...reports(10), ...reports(14)];
  const frozen: FrozenWindow[] = [];
  for (const window of ["tune", "holdout"] as const) {
    const set = await freezeReplaySet({
      window, days: committed[window], readStories: async ({ from, to }) =>
        stories.filter(row => row.date >= from && row.date <= to),
      encode: async texts => texts.map(vectorOf), prefixes: { topic: "topic: ", event: "event: " },
      cases: [], answers: new Map(),
    });
    frozen.push({ set, tree: await replayTreeSetting(set, settings) });
  }
  const scored: string[] = [];
  const registry = await loadMetricRegistry(root);
  const night = (date: string, trials: TreeSettingTrialsRow[], answers: Map<string, TopicTreeVerdictsRow>):
    TopicTrialInput => ({
    trials, frozen, settings, judged, registry, answers, exclude: new Set(answers.keys()), budget: 40, date,
    runId: `${date}-1`, signal: new AbortController().signal, bootstrap: { ...judged.bootstrap, seed: date },
    digestOf: held => createHash("sha256").update(JSON.stringify(held.topics.hdbscan)).digest("hex"),
    score: (_answered, _labels, population, digest) => scored.push(`${population} ${digest.slice(0, 8)}`),
  });

  const first = await runTopicTrials(night("2026-12-20", [], new Map()));
  expect(first.trials.map(row => [row.level, row.status, row.setting])).toEqual(
    [["topic", "tried", '{"topics":{"hdbscan":{"min_cluster_size":5,"min_samples":2}}}']]);
  expect(new Set(first.cases.map(row => row.window))).toEqual(new Set(["tune", "holdout"]));
  expect(first.cases.every(row => row.task === "odd_event" || row.task === "duplicate_topic")).toBe(true);

  // The judge finds an intruder only when the other five share one theme, and merges topics only of one theme.
  const themes = new Map(stories.map(row => [storyKey(row), themeOf(row.title)]));
  const answerOf = (row: typeof first.cases[number]) => {
    const subjects = row.subject_ids.map(subject => ({ key: subject.story_key, theme: themes.get(subject.story_key)! }));
    const apart = subjects.filter(one => subjects.filter(other => other.theme === one.theme).length === 1);
    if (row.task === "duplicate_topic") return new Set(subjects.map(one => one.theme)).size === 1 ? "YES" : "NO";
    const findable = apart.length === 1 && new Set(subjects.map(one => one.theme)).size === 2;
    return findable ? apart[0]!.key : subjects[0]!.key;
  };
  const answers = new Map(first.cases.map(row => [row.case_id, {
    version: "2026-12-27", date: "2026-12-20", run_id: "2026-12-20-2", case_id: row.case_id, judge_model: "judge-a",
    prompt_digest: "a".repeat(64), answer: answerOf(row), answer_swapped: answerOf(row), readings_agree: true,
    decode_seconds: 1,
  } as TopicTreeVerdictsRow]));
  const second = await runTopicTrials(night("2026-12-21", first.trials, answers));
  expect(second.cases).toEqual([]);
  expect(second.trials.map(row => [row.trial_id, row.status, row.reason])).toEqual(
    [[first.trials[0]!.trial_id, "active", "beat the setting in force, with no veto or holdout worse"]]);
  expect(second.trials[0]!.gain_low).toBeGreaterThan(0);
  expect(new Set(scored).size).toBe(4);
}, 120_000);
