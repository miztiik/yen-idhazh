import { afterAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CLUSTER_UUID_NAMESPACE, TopicQualityRowContract, type StoryClustersRow } from "@idhazh/common-contracts";
import { createUuidV5, recordStoryClustersObservation } from "@idhazh/ledger-file-writer";
import { buildMetricRows, listPlacementValues, type MetricValue } from "../src/build-metric-rows";
import { PreviousTopicMapSchema, TopicMapSchema, TRACK_TOPICS_VERSION, type Story, type TopicMap } from "../src/declare-topic-contracts";
import { loadQualitySettings } from "../src/declare-quality-settings";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import type { StoryEncoder } from "../src/encode-story-texts";
import { persistMetricRows, readMetricHistory } from "../src/file-metric-rows";
import { linkStorySets } from "../src/link-story-sets";
import { loadMetricRegistry } from "../src/load-metric-registry";
import { measureEventChains } from "../src/measure-event-chains";
import { measureIdRetention } from "../src/measure-id-retention";
import { listRunTallies } from "../src/measure-lifecycle";
import { measureRunQuality } from "../src/measure-run-quality";
import { listEventThreads, measureClusterSizes, measureTreeShape, measureWeakestLinks } from "../src/measure-tree-shape";
import { parseLabelledPairs } from "../src/read-labelled-pairs";
import { readLiveStoryClusters } from "../src/read-story-clusters";
import { groupRuns } from "../src/report/read-quality-facts";
import { renderLinking } from "../src/report/render-linking-section";
import { renderRunSummary } from "../src/report/render-run-summary";
import { scoreLabelledPairs } from "../src/score-labelled-pairs";

const root = join(import.meta.dir, "../../..");
const scratch = `backend/var/track-topics/test-quality-${randomUUID()}`;
afterAll(() => rm(join(root, scratch), { recursive: true, force: true }));

const settings = await loadTrackTopicsSettings(root);
const registry = await loadMetricRegistry(root);

async function scratchHome(name: string) {
  const home = join(root, scratch, name);
  await mkdir(join(home, "config"), { recursive: true });
  for (const file of ["ledgers.json", "idhazh.json"]) await copyFile(join(root, "config", file), join(home, "config", file));
  return home;
}

const report = (url: string, day = "2026-10-01", title = url) =>
  ({ day, outlet: "Wire", title, summary: title, url: `https://example.test/${url}` });
const pairFile = (rows: readonly [string, ReturnType<typeof report>, ReturnType<typeof report>][]) =>
  JSON.stringify({ rows: rows.map(([id, a, b]) => ({ id, a, b })) });
const verdictFile = (entries: readonly [string, string][]) =>
  entries.map(([pair_id, verdict]) => JSON.stringify({ pair_id, verdict })).join("\n");

const story = (id: string, date: string, title = id): Story => ({
  story_id: id, date, published_at: null, source_id: "wire", source_name: "Wire", title, summary: title,
  url: "https://example.test/story", same_story_as: null, ran_earlier: [],
});

const topic = (topic_id: number) => ({
  topic_id, topic_key: `t${topic_id}`, first_seen: "2026-12-20", label: `t${topic_id}`, summary: null,
  label_reason: null, label_faithfulness: null, keywords: [], topic_sentences: [], story_count: 1, source_count: 1,
  central_story_ids: [], centroid: Array.from({ length: 768 }, () => 0), assign_threshold: 0.5,
});

/** A map whose events list story clusters by id; a cluster is named by its first story, and each story is one unless said. */
function mapOf(
  stories: readonly Story[], events: readonly (readonly string[])[],
  shape: { clusters?: readonly (readonly string[])[]; topicOf?: Record<string, number>; fit?: boolean } = {},
): TopicMap {
  const clusters = shape.clusters ?? stories.map(held => [held.story_id]);
  const members = new Map(clusters.map(ids => [ids[0]!, ids]));
  const topicIds = [...new Set(Object.values(shape.topicOf ?? {}).filter(id => id >= 0))];
  return TopicMapSchema.parse({
    version: TRACK_TOPICS_VERSION, window: { from: "2026-12-12", to: "2026-12-25" }, generated_at: "2026-12-26T00:00:00Z",
    recipe: { encoder_model: "m", encoder_revision: "r", preset_sha256: "a".repeat(64), topic_prefix: "",
      event_prefix: "", settings_version: "2026-12-25" },
    generation: null, fit_reason: shape.fit ? "scheduled" : null, fitted_on: "2026-12-20", refit_due: false,
    briefing: null, topics: topicIds.map(topic),
    story_groups: clusters.map(ids => ({
      group_id: ids[0], story_ids: ids, central_story_id: ids[0], topic_id: shape.topicOf?.[ids[0]!] ?? -1, probability: 0,
    })),
    events: events.map((ids, index) => ({
      event_id: `e${index}`, topic_id: -1, group_ids: ids, central_group_id: ids[0],
      story_ids: ids.flatMap(id => members.get(id)!), source_count: 1,
      first_published_at: null, last_published_at: null, digest: null,
    })),
    stories,
    metrics: { stories: stories.length, story_groups: clusters.length, topics: topicIds.length, events: events.length,
      multi_report_events: 0, outlier_share: 1, largest_topic_share: 0, keyword_diversity: 0, silhouette: null,
      dbcv: null, coherence_cv: null, near_copy_pairs: 0, related_pairs: 0, skipped_stories: 0, new_story_groups: 0,
      new_unassigned_share: null },
    quality: [], sweep: [], stages: [],
  });
}

const byId = (values: readonly MetricValue[]) =>
  Object.fromEntries(values.map(value => [value.metric_id, [value.numerator, value.denominator]]));

test("one occurrence is one event, and a pair unsure or contradicted on a label is left out of that score", () => {
  const { sets, pairs } = parseLabelledPairs(pairFile([
    ["1", report("a"), report("b")], ["2", report("b"), report("a")], ["3", report("c"), report("d")],
    ["4", report("e"), report("f")], ["5", report("f"), report("e")], ["6", report("b"), report("g", "2026-10-02")],
    ["7", report("c"), report("h")],
  ]), verdictFile([["1", "same"], ["2", "same"], ["3", "cannot_tell"], ["4", "same"], ["5", "different"],
    ["6", "different"], ["7", "cannot_tell"]]),
  verdictFile([["3", "cannot_tell"], ["5", "different"], ["6", "same"], ["7", "different"]]));
  expect(pairs.map(pair => [pair.same_event, pair.same_occurrence, pair.days_apart]))
    .toEqual([[true, true, 0], [true, false, 1], [false, null, 0]]);
  expect(sets.map(set => set.map(held => held.title).sort())).toEqual([["a", "b", "g"], ["c", "h"]]);
});

test("wrong joins, missed joins, B-Cubed and CEAF-e are scored on events, near copies on occurrences", () => {
  const pair = (a: string, b: string, same_event: boolean | null, same_occurrence: boolean, days_apart = 0) =>
    ({ a, b, same_event, same_occurrence, days_apart });
  const scores = scoreLabelledPairs({
    // e and f are one event told as two occurrences; g and h have no event label, so they only count as a copy.
    pairs: [pair("a", "b", true, true), pair("c", "d", false, false, 1), pair("e", "f", true, false, 1),
      pair("g", "h", null, true)],
    events: [["a", "b"], ["c", "d"], ["e"], ["f"], ["g"], ["h"]],
    similarity: [0.95, 0.92, 0.5, 0.99],
    nearCopySimilarity: 0.9,
  });
  expect(scores).toMatchObject({
    labelled_reports: 6, labelled_same_pairs: 2, labelled_different_pairs: 1, wrong_join_share: 1,
    missed_join_share: 0.5, next_day_wrong_join_share: 1, next_day_missed_join_share: 1,
    next_day_same_pairs: 1, next_day_different_pairs: 1, near_copy_labelled_pairs: 3,
  });
  expect(scores.near_copy_precision).toBeCloseTo(2 / 3);
  expect(scores.b_cubed_precision).toBeCloseTo(5 / 6);
  expect(scores.b_cubed_recall).toBeCloseTo(5 / 6);
  expect(scores.ceaf_e_f1).toBeCloseTo((1 + 2 / 3 + 2 / 3) * 2 / 8);
});

test("a templated daily series shows as a long chain that repeats its headline", () => {
  const series = [20, 21, 22, 23, 24].map(day =>
    story(`g${day}`, `2026-12-${day}`, `Gold rate in Chennai today, ${day} December: Rs ${day}0 a gram`));
  const reruns = [story("r1", "2026-12-20", "Port strike ends after talks"), story("r2", "2026-12-20", "Port strike ends after talks")];
  const map = mapOf([...series, ...reruns], [series.map(held => held.story_id), reruns.map(held => held.story_id)]);
  expect(measureEventChains(map, 72)).toEqual({
    multi_day_events: 1, events_longer_than_join_window: 1, longest_event_days: 5, repeated_headline_events: 1,
  });
});

test("one event split across two topics and one three-day event are counted exactly", () => {
  const stories = [
    story("a", "2026-12-20"), story("b", "2026-12-20"),
    story("c", "2026-12-20"), story("d", "2026-12-21"), story("e", "2026-12-22"),
    story("f", "2026-12-20"), story("g", "2026-12-20"),
  ];
  const map = mapOf(stories, [["a", "b"], ["c", "d", "e"], ["f", "g"]],
    { topicOf: { a: 0, b: 1, c: 0, d: 0, e: 0, f: 0, g: -1 } });
  expect(byId(measureTreeShape(map, 72))).toMatchObject({
    events_across_topics: [1, 3], events_partly_unplaced: [1, 3], multi_day_events: [1, 3], longest_event_days: [3, 1],
    event_span_days: [5, 3], reports_per_event: [7, 3], event_singletons: [0, 3], cluster_copy_share: [0, 7],
  });
});

test("a weakest link is the lowest similarity between consecutive story clusters, oldest first", () => {
  const map = mapOf([story("late", "2026-12-22"), story("early", "2026-12-20"), story("middle", "2026-12-21")],
    [["late", "early", "middle"]]);
  const threads = listEventThreads(map);
  expect(threads.map(thread => thread.map(held => held.story_id))).toEqual([["early", "middle", "late"]]);
  expect(measureWeakestLinks(threads, [0.9, 0.4])).toEqual({ metric_id: "event_weakest_link", numerator: 0.4, denominator: 1 });
  expect(() => measureWeakestLinks(threads, [0.9])).toThrow("one similarity");
});

test("an ID is kept while it stays with most of its stories, and topics count only on a fit", () => {
  const stories = ["a", "b", "c", "d", "e", "f"].map(id => story(id, "2026-12-20"));
  const before = mapOf(stories, [["a", "b", "c"], ["d", "e"], ["f"]],
    { topicOf: { a: 0, b: 0, c: 0, d: 1, e: 1, f: 1 } });
  const previous = PreviousTopicMapSchema.parse(Object.fromEntries(
    Object.keys(PreviousTopicMapSchema.shape).map(key => [key, before[key as keyof TopicMap]])));
  // The first event keeps most of its stories and its ID; the second moved whole into it, and most of topic 1 did too.
  const after = (fit: boolean) => mapOf(stories, [["a", "b", "d", "e"], ["c"], ["f"]],
    { fit, topicOf: { a: 0, b: 0, c: 0, d: 0, e: 0, f: 1 } });
  expect(byId(measureIdRetention(previous, after(true), 3))).toEqual({
    cluster_id_retention: [0, 0], event_id_retention: [1, 2], topic_id_retention: [1, 2],
  });
  expect(measureIdRetention(previous, after(false), 3).map(value => value.metric_id))
    .toEqual(["cluster_id_retention", "event_id_retention"]);
  // A map saved before IDs lasted would otherwise read as every ID lost.
  expect(measureIdRetention({ ...previous, version: "2026-12-25" }, after(true), 3)).toEqual([]);
});

test("an even split keeps no ID: neither half holds most of a cluster's, an event's or a topic's stories", () => {
  const stories = ["a", "b", "c", "d", "e", "f"].map(id => story(id, "2026-12-20"));
  const before = mapOf(stories, [["a"], ["e", "f"]],
    { clusters: [["a", "b", "c", "d"], ["e"], ["f"]], topicOf: { a: 0, e: 0, f: 0 } });
  const previous = PreviousTopicMapSchema.parse(Object.fromEntries(
    Object.keys(PreviousTopicMapSchema.shape).map(key => [key, before[key as keyof TopicMap]])));
  // The cluster splits 2/2, the two-story event into single stories and the topic 3/3; one half keeps each old ID.
  const after = mapOf(stories, [["a"], ["e"], ["c"], ["f"]],
    { fit: true, clusters: [["a", "b"], ["c", "d"], ["e"], ["f"]], topicOf: { a: 0, e: 0, c: 1, f: 1 } });
  expect(byId(measureIdRetention(previous, after, 3))).toEqual({
    cluster_id_retention: [0, 1], event_id_retention: [0, 2], topic_id_retention: [0, 1],
  });
});

test("story cluster sizes come from the newest observation on the window's newest day", async () => {
  const home = await scratchHome("clusters");
  // Each observation keeps the clusters the one before it held and adds clusters of the given sizes.
  const observe = async (day: string, sizes: readonly number[], previous: StoryClustersRow | null, hour: number) => {
    const cutoff = `${day}T${String(hour).padStart(2, "0")}:00:00Z`;
    const expires = `${day}T23:00:00Z`;
    const held = previous?.active.clusters ?? [];
    const added = sizes.map((size, index) => ({
      cluster_id: createUuidV5(CLUSTER_UUID_NAMESPACE, `${day}-${hour}-${index}`),
      keys: Array.from({ length: size }, (_, key) => ({
        canonical_key: `${hour}${index}${key}`.padEnd(64, "0"), first_accepted_at: cutoff,
      })).sort((a, b) => a.canonical_key.localeCompare(b.canonical_key)),
      last_report_at: cutoff, expires_at: expires,
    }));
    const run = `${day}-${hour}`;
    const digest = {
      date: day, items: [], runs: Array.from({ length: previous === null ? 1 : 2 }, (_, n) => ({ n: n + 1, run_id: run })),
    };
    const recorded = await recordStoryClustersObservation({
      stateDir: join(home, "state"), configDir: join(root, "config"), day: digest, digestJson: JSON.stringify(digest),
      candidate: {
        version: "2026-12-06", accepted_base: "b".repeat(40), source_delivery: run, cutoff,
        admitted_fresh_keys: added.flatMap(cluster => cluster.keys.map(key => key.canonical_key)),
        groups: added.map(cluster => ({
          canonical_keys: cluster.keys.map(key => key.canonical_key), cluster_id: cluster.cluster_id,
        })),
        active: { version: "2026-12-06", cutoff, clusters: [...held, ...added] },
        lifecycle: added.map(cluster => ({
          cluster_id: cluster.cluster_id, state: "active" as const, changed_at: cutoff, last_report_at: cutoff,
          expires_at: expires, survivor_id: null,
        })),
      },
      previous, recipeSha256: "c".repeat(64), maxLifecycleEntries: 100, completedItemIds: [], observedAtUtc: cutoff,
      identity: { run_id: run, attempt: 1, job: "assemble", shard: 0, producer: "idhazh.stages.assemble",
        git_sha: "d".repeat(40), pipeline_name: null, task_name: null },
    });
    if (recorded.status !== "written") throw new Error(`observation was ${recorded.status}`);
    return recorded.row;
  };
  await observe("2026-12-20", [4], null, 8);
  const morning = await observe("2026-12-21", [3, 1, 1], null, 8);
  await observe("2026-12-21", [2], morning, 9);

  const sizes = async (from: string, to: string) => {
    const clusters = await readLiveStoryClusters(home, { from, to });
    return clusters === null ? null : byId(measureClusterSizes(clusters));
  };
  expect(await sizes("2026-12-19", "2026-12-22")).toEqual(
    { cluster_size_p95: [3, 1], cluster_size_max: [3, 1], cluster_singletons: [2, 4] });
  expect(await sizes("2026-12-19", "2026-12-20")).toEqual(
    { cluster_size_p95: [4, 1], cluster_size_max: [4, 1], cluster_singletons: [0, 1] });
  expect(await sizes("2026-12-10", "2026-12-18")).toBeNull();
}, 30_000);

test("every measure the old topic-quality row carried has a registry id or is not collected", () => {
  const context = new Set(["version", "date", "run_id", "window_from", "window_to", "fit_reason", "fitted_on",
    "settings_version", "encoder_preset_sha256"]);
  // Old columns whose number now sits under another id, as its value, numerator or denominator.
  const nowIn: Record<string, string> = {
    stories: "outlier_share", story_groups: "cluster_copy_share", events: "reports_per_event",
    multi_report_events: "event_span_days", b_cubed_precision: "labelled_b_cubed_precision",
    b_cubed_recall: "labelled_b_cubed_recall", b_cubed_f1: "labelled_b_cubed_f1", ceaf_e_f1: "labelled_ceaf_e_f1",
    wrong_join_share: "labelled_wrong_join_share", missed_join_share: "labelled_missed_join_share",
    next_day_wrong_join_share: "labelled_next_day_wrong_join_share",
    next_day_missed_join_share: "labelled_next_day_missed_join_share",
    near_copy_precision: "labelled_near_copy_precision", labelled_reports: "labelled_b_cubed_precision",
    labelled_same_pairs: "labelled_missed_join_share", labelled_different_pairs: "labelled_wrong_join_share",
    near_copy_labelled_pairs: "labelled_near_copy_precision",
  };
  const declared = new Set([...registry.metrics, ...registry.not_collected].map(entry => entry.id));
  const columns = Object.keys(TopicQualityRowContract.schema.shape).filter(column => !context.has(column));
  expect(columns.filter(column => !declared.has(nowIn[column] ?? column))).toEqual([]);
});

test("a value for a metric the registry does not declare is refused", () => {
  const build = (values: MetricValue[], judgeFingerprint: string | null = null) => buildMetricRows({
    registry, values, date: "2026-12-26", runId: "2026-12-26-1", population: "live",
    settingDigest: "e".repeat(64), judgeFingerprint,
  });
  expect(() => build([{ metric_id: "silhouette", numerator: 1, denominator: 1 }])).toThrow("not a metric in the registry");
  expect(() => build([{ metric_id: "topics", numerator: 1, denominator: 1 }], "judge")).toThrow("takes no judge fingerprint");
  expect(build([{ metric_id: "event_singletons", numerator: 0, denominator: 0 }])).toEqual([]);
  expect(build([{ metric_id: "events_across_topics", numerator: 42, denominator: 647 }])).toMatchObject([
    { metric_id: "events_across_topics", level: "tree", metric_version: "2026-12-27", judge_fingerprint: null },
  ]);
});

test("a council night's judge measures and a placement run's drift are not topic runs in the report", () => {
  const rows = (runId: string, values: MetricValue[], judgeFingerprint: string | null) => buildMetricRows({
    registry, values, date: "2026-12-26", runId, population: "live", settingDigest: "e".repeat(64), judgeFingerprint,
  });
  const topicRun = [
    ...rows("2026-12-26-1", [{ metric_id: "events_across_topics", numerator: 1, denominator: 9 }], null),
    ...rows("2026-12-26-1", [{ metric_id: "judge_audit_agreement", numerator: 8, denominator: 9 }], "judge"),
  ];
  const councilNight = rows("2026-12-26-7", [{ metric_id: "judge_planted_caught", numerator: 11, denominator: 11 }], "judge");
  const placementRun = rows("2026-12-26-9", [
    ...listPlacementValues({ new_clusters: 40, uncovered: 4 }), ...listRunTallies({ recovered: 1, retired: 0 }),
  ], null);
  expect(placementRun.map(row => row.metric_id)).toEqual(["new_unassigned_share", "events_recovered", "events_retired"]);
  expect(groupRuns([...topicRun, ...councilNight, ...placementRun]).map(run => [run.run_id, run.rows.size]))
    .toEqual([["2026-12-26-1", 2]]);
});

test("the report and run summary leave out a score measured under an older definition", () => {
  const rows = buildMetricRows({
    registry, date: "2026-12-28", runId: "2026-12-28-1", population: "live", settingDigest: "e".repeat(64),
    judgeFingerprint: null, values: [
      { metric_id: "labelled_wrong_join_share", numerator: 201, denominator: 493 },
      { metric_id: "labelled_missed_join_share", numerator: 81, denominator: 561 },
    ],
  });
  // The wrong joins as scored before, on occurrence labels.
  const [run] = groupRuns(rows.map(row => row.metric_id !== "labelled_wrong_join_share" ? row
    : { ...row, metric_version: "2026-12-27" }));
  const quality = { registry, current: run!, history: [run!] };
  const map = mapOf([story("x", "2026-12-20")], [["x"]]);
  for (const text of [renderLinking(quality), renderRunSummary(map, null, quality)]) {
    expect(text).toContain("81 of 561");
    expect(text).not.toContain("201 of 493");
  }
});

describe("replaying story sets", () => {
  // Vectors stand in for the encoder: the linker's rules are what is under test.
  const encoder = {
    encode: async (texts: readonly string[]) => texts.map(text => text.includes("flood") ? [1, 0] : [0, 1]),
  } as unknown as StoryEncoder;
  const linkSets = (request: Parameters<typeof linkStorySets>[0]["request"]) =>
    linkStorySets({ request, settings, encoder, operation: {} as never, signal: new AbortController().signal });

  test("each set links on its own, so no event crosses sets", async () => {
    const linked = await linkSets({
      version: TRACK_TOPICS_VERSION,
      sets: [
        [story("a", "2026-10-01", "flood warning"), story("b", "2026-10-02", "flood spreads")],
        [story("c", "2026-10-01", "flood recedes"), story("d", "2026-10-01", "strike")],
      ],
      compare: [["a", "b"], ["c", "d"]],
    });
    expect(linked.events).toEqual([["a", "b"], ["c"], ["d"]]);
    expect(linked.similarity).toEqual([1, 0]);
  });

  test("a run's rows hold the replay and weakest link and read back, and unread pairs add nothing", async () => {
    const home = await scratchHome("run");
    await writeFile(join(home, "pairs.json"), pairFile([["1", report("flood-a"), report("flood-b")]]));
    // Two occurrences of one event, so only the event label makes a missed join of them.
    await writeFile(join(home, "verdicts.jsonl"), verdictFile([["1", "different"]]));
    await writeFile(join(home, "event-verdicts.jsonl"), verdictFile([["1", "same"]]));
    const quality = await loadQualitySettings(root);
    const map = mapOf([story("x", "2026-12-20", "flood"), story("y", "2026-12-21", "flood")], [["x", "y"]]);
    const measure = (event_verdicts_file: string) => measureRunQuality({
      root: home, map, previous: null, settings, registry, date: "2026-12-26", runId: "42",
      // One split that undid a recent merge.
      revisions: [{
        kind: "split", event_id: "e", other_event_id: "f", cluster_ids: ["x"], reverses_merge: true,
        report: { cluster_id: "x", story_id: "x", day: "2026-12-20" },
        members: [{ cluster_id: "y", story_id: "y", day: "2026-12-21" }],
      }],
      quality: { ...quality, labelled_pairs: {
        pairs_file: "pairs.json", occurrence_verdicts_file: "verdicts.jsonl", event_verdicts_file,
      } },
      linkSets, signal: new AbortController().signal,
      tree: {
        lifecycle: { hot: 4, emerging: 2, active: 1, fading: 1, recovered: 0, retired: 3 },
        events: [["t", "u"], ["t", null], ["t", null], [null, null]].map(([topic_id, also_topic_id], at) => ({
          event_id: `e-${at}`, topic_id: topic_id!, also_topic_id: also_topic_id!, name: null, state: null, tau_days: 1,
        })),
      },
    });
    const rows = await measure("event-verdicts.jsonl");
    const values = byId(rows);
    expect(values).toMatchObject({
      event_weakest_link: [1, 1], labelled_b_cubed_f1: [1, 1], labelled_missed_join_share: [0, 1],
      events_emerging: [2, 4], events_retired: [3, 1],
      // Of the events in a topic only, so the one in none is no part of it.
      event_second_topic_share: [1, 3],
      event_merges: [0, 1], event_splits: [1, 1], event_merge_reversals: [1, 1],
    });
    expect(values.labelled_wrong_join_share).toBeUndefined();
    expect(rows.every(row => row.run_id === "2026-12-26-42" && row.population === "live")).toBe(true);
    const unread = byId(await measure("absent.jsonl"));
    expect([unread.labelled_b_cubed_f1, unread.event_weakest_link]).toEqual([undefined, [1, 1]]);

    const files = await persistMetricRows({
      root: home, outputRoot: join(home, "state"), rows, attempt: 1, revision: "0".repeat(40),
    });
    expect(files.map(file => file.path.split("/").slice(0, 2).join("/"))).toEqual(["raw/topic-metrics"]);
    const history = await readMetricHistory(home, "2026-12-28", 3);
    expect(history).toEqual(rows);
    const [current] = groupRuns(history);
    const html = renderLinking({ registry, current: current!, history: [] });
    expect(html).toContain("Event linking");
    expect(html).toContain("Missed joins");
  });
});
