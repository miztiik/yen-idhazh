/** Keep frozen vectors in the snapshot, and try one topic clustering setting from filing to decision. */
import { afterAll, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { TopicTreeVerdictsRow, TreeSettingTrialsRow } from "@idhazh/common-contracts";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { decideTopicTrial } from "../src/decide-topic-trial";
import { loadQualitySettings } from "../src/declare-quality-settings";
import type { Story } from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { freezeReplaySet } from "../src/freeze-replay-set";
import { keepReplayVectors, REPLAY_FILE } from "../src/keep-replay-vectors";
import type { KeptStoryFacts } from "../src/keep-story-facts";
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

const keptFacts = (story_key: string): KeptStoryFacts => ({
  version: "2026-12-27", story_key, entities: [], who: [], did: null, whom: [], where: [], when_from: null,
  when_to: null, when_precision: null, negated: false, planned: false, text_fingerprint: null,
  fingerprint_complete: false,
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
  const keep = (stories: Story[], recipe = RECIPE, facts: KeptStoryFacts[] = []) =>
    keepReplayVectors({ directory: scratch, stories, recipe, encoder, facts });
  // Kept facts name a published item id.
  const first = [{ ...story("2026-12-10", "quake hits"), story_id: "quake-hits-10" },
    { ...story("2026-12-11", "cup final"), story_id: "cup-final-11" }];
  expect(await keep(first)).toEqual({ held: 2, encoded: 2, written: true, facts: [] });
  expect(calls.map(texts => texts.length)).toEqual([2, 2]);
  calls.length = 0;
  cached.clear();
  expect(await keep(first)).toEqual({ held: 2, encoded: 0, written: false, facts: [] });
  expect(calls.flat()).toEqual([]);
  // Every held vector reaches the encoder's cache under both prefixes, as the float32 the file holds.
  expect(cached.get("topic: quake hits. quake hits")).toEqual([Math.fround(0.29), 0.5, 0.25, 1]);
  expect(cached.size).toBe(4);
  expect(await keep([...first, story("2026-12-12", "vote")])).toMatchObject({ held: 3, encoded: 1, written: true });
  // Facts outlive the story row they came from, and a new recipe keeps them.
  const facts = [keptFacts(first[0]!.story_id), keptFacts("not-frozen-99")];
  expect((await keep(first, RECIPE, facts)).facts.map(one => one.story_key)).toEqual([first[0]!.story_id]);
  expect((await keep(first)).written).toBe(false);
  const moved = await keep(first, { ...RECIPE, topic_prefix: "clusters: " });
  expect([moved.encoded, moved.facts.length]).toEqual([2, 1]);
  // A file kept before facts were still reads.
  const older = new Bun.Archive({
    "replay.json": JSON.stringify({ version: "2026-12-27", recipe: RECIPE, texts: [] }),
    "meaning.f32": new Uint8Array(), "topic.f32": new Uint8Array(),
  });
  await Bun.write(join(scratch, REPLAY_FILE), await older.bytes());
  expect(await keep(first)).toMatchObject({ encoded: 2, facts: [] });
});

/** Two large blobs mix two themes each, so no odd one out is found in them; four small blobs hold one theme each. */
const BLOBS = [
  { themes: ["river flood", "rail strike"], size: 32 }, { themes: ["chip tariff", "bank merger"], size: 32 },
  { themes: ["dam burst"], size: 8 }, { themes: ["steel duty"], size: 8 },
  { themes: ["vote count"], size: 8 }, { themes: ["heat wave"], size: 8 },
];
const themeOf = (title: string) => BLOBS.flatMap(blob => blob.themes).findIndex(theme => title.includes(theme));
const blobOf = (title: string) => BLOBS.findIndex(blob => blob.themes.some(theme => title.includes(theme)));
const noise = (text: string, length: number) => {
  const bytes = createHash("sha512").update(text).digest();
  return Array.from({ length }, (_, axis) => bytes[axis]! / 255 - 0.5);
};
// Event vectors are unrelated, so each story is its own event; topic vectors sit near their blob.
const vectorOf = (text: string) => text.startsWith("event: ") ? noise(text, 64)
  : noise(text, 8).map((value, axis) => value * 0.1 + (axis === blobOf(text) ? 1 : 0));
const reports = (first: number) => BLOBS.flatMap((blob, at) => Array.from({ length: blob.size }, (_, index) =>
  story(`2026-12-${first + (at + index) % 3}`, `${blob.themes[index % blob.themes.length]} report ${index}`)));

test("a topic trial is filed, asked, judged and adopted on a sure intruder gain", async () => {
  const loaded = await loadTrackTopicsSettings(root);
  const settings = {
    ...loaded,
    // The setting in force needs 12 events a topic, so only the mixed blobs stand; the sweep also keeps the small ones.
    topics: {
      ...loaded.topics, umap: { ...loaded.topics.umap, n_neighbors: 7 },
      hdbscan: { ...loaded.topics.hdbscan, min_cluster_size: 12, min_samples: 2 },
      sweep: [{ min_cluster_size: 5, min_samples: 2 }],
    },
  };
  const committed = (await loadQualitySettings(root)).judged!;
  const judged = { ...committed, topic_trials: true, min_trial_cases: 6, topic_trial_duplicate_cases: 2,
    topic_trial_min_retention: 0, bootstrap: { resamples: 200, confidence: 0.95 },
    tune: { from: "2026-12-10", to: "2026-12-13" }, holdout: { from: "2026-12-14", to: "2026-12-17" } };
  const stories = [...reports(10), ...reports(14)];
  const frozen: FrozenWindow[] = [];
  for (const window of ["tune", "holdout"] as const) {
    const set = await freezeReplaySet({
      window, days: judged[window], readStories: async ({ from, to }) =>
        stories.filter(row => row.date >= from && row.date <= to),
      encode: async texts => texts.map(vectorOf), prefixes: { topic: "topic: ", event: "event: " },
      cases: [], answers: new Map(),
    });
    frozen.push({ set, tree: await replayTreeSetting(set, settings) });
  }
  const scored: string[] = [];
  const committedRegistry = await loadMetricRegistry(root);
  // Which small blobs the coarse setting leaves unplaced varies, and the band veto has its own test.
  const registry = { ...committedRegistry, metrics: committedRegistry.metrics.map(metric =>
    metric.id === "outlier_share" ? { ...metric, target: { at_most: 1 } } : metric) };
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
  // Switched off, a waiting trial is closed and nothing more is asked.
  const off = await runTopicTrials({ ...night("2026-12-21", first.trials, answers),
    judged: { ...judged, topic_trials: false } });
  expect(off).toMatchObject({ cases: [], trials: [{ trial_id: first.trials[0]!.trial_id, status: "held" }] });
  const second = await runTopicTrials(night("2026-12-21", first.trials, answers));
  expect(second.cases).toEqual([]);
  expect(second.trials.map(row => [row.trial_id, row.status, row.reason])).toEqual(
    [[first.trials[0]!.trial_id, "active", "beat the setting in force, with no veto or holdout worse"]]);
  expect(second.trials[0]!.gain_low).toBeGreaterThan(0);
  expect(new Set(scored).size).toBe(4);
}, 120_000);

test("a topic candidate is held when any veto is worse", () => {
  const moved = (gain: number, low: number) => ({ current: 0.3, candidate: 0.3 + gain, gain, low, high: gain + 0.1 });
  const sure = ["topic_intruder_accuracy", moved(0.3, 0.1)] as const;
  const decide = (change: Partial<Parameters<typeof decideTopicTrial>[0]>) => decideTopicTrial({
    tune: new Map([sure]), holdout: new Map([["topic_intruder_accuracy", moved(0, -0.2)]]),
    unplaced: [{ current: 0.2, candidate: 0.25 }], band: { at_least: 0.15, at_most: 0.3 }, retention: 1,
    minRetention: 0.5, ...change,
  }).reason;
  const adopted = "beat the setting in force, with no veto or holdout worse";
  expect(decide({})).toBe(adopted);
  // Moving towards the band is not worse, even from outside it.
  expect(decide({ unplaced: [{ current: 0.05, candidate: 0.1 }] })).toBe(adopted);
  expect(decide({ unplaced: [{ current: 0.2, candidate: 0.4 }] })).toContain("unplaced");
  expect(decide({ retention: 0.4 })).toContain("keep their ID");
  expect(decide({ tune: new Map([sure, ["topic_duplicate_share", moved(0.2, 0.05)]]) })).toContain("duplicate");
  expect(decide({ holdout: new Map([["topic_intruder_accuracy", moved(-0.1, -0.3)]]) })).toContain("holdout");
});
