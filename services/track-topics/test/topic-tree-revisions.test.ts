/** Do the merge and split passes wait for two agreeing runs, and drop what a later run no longer finds? */
import { afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readSnapshotDraft, writeSnapshotDraft } from "@idhazh/persist-state/directory";
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import { idOfNewTopic } from "../src/allocate-tree-ids";
import { carryTreeNames, forgetRenamedTopics } from "../src/carry-tree-names";
import { cosine } from "../src/compare-vectors";
import type { JoinScorer } from "../src/declare-join-scorer";
import type { PreviousTopicMap, Story } from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings, type TrackTopicsSettings } from "../src/declare-topic-settings";
import { emptyTree, type TreeTopic } from "../src/declare-topic-tree";
import type { IntruderResult } from "../src/declare-tree-stage-contracts";
import { cacheScores, findEventMerge, findEventSplits, type ClusterPoint } from "../src/find-event-revisions";
import { rejoinDuplicates } from "../src/fit-tree-topics";
import { listMergeCandidates } from "../src/list-merge-candidates";
import { createChangeLog } from "../src/record-graph-changes";
import type { WindowEvent } from "../src/view-window-tree";
import {
  eventOf, NOW, openTreeHarness, readPublished, repository, runTreeJob, story, TREE, type TreeHarness,
} from "./run-tree-job";

const RECIPE: EncoderRecipe = {
  preset: "config/text-encoder/presets/example.json", event_prefix: "event: ", topic_prefix: "topic: ",
  dimensions: 4, precision: "float32",
};
const degrees = (angle: number) => [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180), 0, 0];
// Each headline ends with its vector's angle, so a test reads how far a report sits from its founder.
const encode = async (texts: readonly string[]) => texts.map(text => degrees(Number(/ at (\d+)/.exec(text)![1])));
const report = (id: string, title: string, angle: number, hour: number) => story(id, `${title} at ${angle}`, hour);

const cluster = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const [C1, C2, C3, C9] = [cluster(1), cluster(2), cluster(3), cluster(9)];

let settings: TrackTopicsSettings;
let harness: TreeHarness;

beforeAll(async () => {
  settings = { ...await loadTrackTopicsSettings(repository), tree: TREE };
});
beforeEach(async () => {
  harness = await openTreeHarness();
});
afterEach(async () => {
  await harness.close();
});

const run = (
  runId: string, stories: Story[], placed: Record<string, string>, scorer?: JoinScorer,
  confirmed: [string, string][] = [],
) => runTreeJob(harness, {
  stories, placed, recipe: RECIPE, encode, settings, revise: runId, confirmed,
  ...scorer === undefined ? {} : { scorer },
});
const published = () => readPublished(harness, RECIPE);
const resolve = (ids: string[]) => harness.withJob(async clients => {
  const load = await clients.state.load({ allow_empty_start: false });
  await clients.graph.open(load.directory);
  return Object.fromEntries(await clients.graph.resolveIds(ids));
});

describe("rules", () => {
  const point = (id: string, angle: number, stories: number, created_at: string): ClusterPoint =>
    ({ id, meaning: degrees(angle), contributions: stories, names: [], stories, created_at });
  const rule = { join_window_hours: 72, link_similarity: 0.88, anchored_similarity: 0.85, anchored_shared: 2,
    founder_floor: 0.75, merge_gap_days: 10 };

  test("a split waits when the part that drifted holds more reports than the founder's", async () => {
    const event = (drifted: number) => ({
      id: "e1", founder: degrees(0), founder_cluster_id: "a", first_at: 0, last_at: 0,
      clusters: [point("a", 0, 2, "2026-12-20T01:00:00Z"), point("b", 80, drifted, "2026-12-20T02:00:00Z")],
    });
    expect(await findEventSplits(event(2), rule))
      .toMatchObject({ held: false, splits: [{ anchor_id: "b", cluster_ids: ["b"] }] });
    expect(await findEventSplits(event(3), rule)).toEqual({ held: true, splits: [] });
  });

  test("checks that share story clusters score each pair once", async () => {
    let scored = 0;
    const joins = cacheScores({ of: (a, b) => { scored++; return cosine(a.meaning, b.meaning); }, cut: 0.75 });
    const event = (id: string, angle: number) => ({
      id, founder: degrees(angle), founder_cluster_id: `${id}-0`, first_at: 0, last_at: 0,
      clusters: [0, 1].map(n => point(`${id}-${n}`, angle + n, 1, "2026-12-20T01:00:00Z")),
    });
    await findEventMerge(event("a", 0), event("b", 2), rule, joins);
    await findEventMerge(event("c", 4), event("a", 0), rule, joins);
    // Six pairs, then five new ones: the pair inside the event both checks hold is scored once.
    expect(scored).toBe(11);
  });

  test("a merge check over two events of 1,000 story clusters each stays quick", async () => {
    const many = (id: string, angle: number) => ({
      id, founder: degrees(angle), founder_cluster_id: `${id}-0`, first_at: 0, last_at: 0,
      clusters: Array.from({ length: 1000 }, (_, n) => point(`${id}-${n}`, angle + n % 10, 1, "2026-12-20T01:00:00Z")),
    });
    const [a, b] = [many("a", 0), many("b", 20)];
    const started = performance.now();
    expect(await findEventMerge(a, b, rule)).not.toBeNull();
    expect(performance.now() - started).toBeLessThan(15_000);
  }, 120_000);

  test("a name many events use proposes no merge", () => {
    const acme = [["acme"]], zorvex = [["zorvex labs", "labs", "zorvex"]];
    const names = new Map([["a", [...acme, ...zorvex]], ["b", [...acme, ...zorvex]], ["c", acme], ["d", acme]]);
    expect(listMergeCandidates({ names, related: [["c", "d"]], checked: new Set(["a", "c"]), maxHolders: 2, sharedNames: 1 }))
      .toEqual([["a", "b"], ["c", "d"]]);
  });

  test("a topic a revision renamed is named again instead of taking the saved map's words", () => {
    const tree = emptyTree();
    tree.topics.set("t1", { name: "new words", summary: null, label_reason: "not_labelled" } as unknown as TreeTopic);
    const previous = {
      topics: [{ topic_key: "t1", label: "old words", summary: null, label_reason: null, topic_sentences: [] }],
      events: [],
    } as unknown as PreviousTopicMap;
    const changes = createChangeLog({ baseSnapshotId: null, decidedAt: NOW.toISOString(), ruleVersion: "test" });
    carryTreeNames({ tree, previous: forgetRenamedTopics(previous, new Set(["t1"])), changes });
    expect(tree.topics.get("t1")!.name).toBe("new words");
  });

  test("a full fit keeps one saved topic whose parts the merge rule would put back together", () => {
    const settings = {
      tree: TREE, topics: { ctfidf: { bm25_weighting: false, reduce_frequent_words: false } },
    } as unknown as TrackTopicsSettings;
    const member = (topic: string, name: string, angle: number) =>
      ({ event: { topic_id: topic, names: [[name, 3]] }, topic: degrees(angle) }) as unknown as WindowEvent;
    const groups = (first: string, second: string) => [
      { label: 0, members: [member(first, "zorvex", 0), member(first, "zorvex", 5)] },
      { label: 1, members: [member(second, "zorvex", 10)] },
      { label: 2, members: [member("t9", "kestrel", 90)] },
    ];
    const tree = { ...settings, tree: { ...TREE, topic_shared_terms: 1 } };
    expect(rejoinDuplicates(groups("t1", "t1"), tree).map(group => [group.label, group.members.length]))
      .toEqual([[0, 3], [2, 1]]);
    // Two saved topics merge only once two runs agree, never inside a fit.
    expect(rejoinDuplicates(groups("t1", "t2"), tree)).toHaveLength(3);
  });
});

describe("events", () => {
  const founding = [
    report("news-01", "Quake hits port city", 0, 1), report("news-02", "Quake hits port city again", 2, 2),
    report("news-03", "Port city counts quake damage", 4, 3), report("news-04", "Rescuers search rubble", 14, 4),
  ];
  const placed = { "news-01": C1, "news-02": C1, "news-03": C1, "news-04": C2 };
  // The service puts two reports of another kind into the second story cluster, so its centre drifts away.
  const drifted = [...founding, report("news-05", "Rate decision due", 80, 5), report("news-06", "Rates held", 85, 6)];
  const driftedInto = { ...placed, "news-05": C2, "news-06": C2 };

  test("a drifted story cluster splits off after two agreeing runs, not one", async () => {
    await run("run-1", founding, placed);
    const event = eventOf((await published()).tree, "news-01");
    const first = await run("run-2", drifted, driftedInto);
    expect(first.revised).toMatchObject({ proposed: { merges: 0, splits: 1 }, revisions: [] });
    expect(eventOf((await published()).tree, "news-04")).toBe(event);

    const second = await run("run-3", drifted, driftedInto);
    const { tree, eventRows } = await published();
    const split = eventOf(tree, "news-04");
    expect(split).not.toBe(event);
    expect(eventOf(tree, "news-01")).toBe(event);
    expect([...tree.events.get(split)!.cluster_ids]).toEqual([C2]);
    expect(tree.events.get(split)!.founder_story_id).toBe("news-04");
    expect(eventRows.find(row => row.event_id === event)!.count).toBe(3);
    expect(second.revised!.revisions).toMatchObject([{
      kind: "split", event_id: event, other_event_id: split, cluster_ids: [C2], reverses_merge: false,
      report: { story_id: "news-04" }, members: [{ story_id: "news-01" }],
    }]);
    const published3 = await run("run-4", drifted, driftedInto);
    expect(published3.revised).toMatchObject({ proposed: { merges: 0, splits: 0 }, revisions: [] });
  }, 120_000);

  test("a proposal a later run no longer finds is dropped, so finding it again starts over", async () => {
    await run("run-1", founding, placed);
    const event = eventOf((await published()).tree, "news-01");
    await run("run-2", drifted, driftedInto);
    // The service moves the odd reports out again.
    await run("run-3", drifted, { ...placed, "news-05": C9, "news-06": C9 });
    await run("run-4", drifted, driftedInto);
    expect(eventOf((await published()).tree, "news-04")).toBe(event);
    await run("run-5", drifted, driftedInto);
    expect(eventOf((await published()).tree, "news-04")).not.toBe(event);
  }, 120_000);

  // Two founders apart at first, whose second story cluster then draws close to the first one.
  const founders = [
    report("news-01", "Regulators probe Zorvex Labs recall", 0, 1), report("news-02", "Zorvex Labs halts sales", 35, 2),
  ];
  const widened = [
    ...founders, report("news-03", "Zorvex Labs widens recall", 5, 3), report("news-04", "Zorvex Labs expands recall", 8, 4),
  ];
  const widenedInto = { "news-01": C1, "news-02": C2, "news-03": C2, "news-04": C2 };

  test("two agreeing founders merge only once the judge confirms them, the other ID kept as an alias", async () => {
    await run("run-1", founders, { "news-01": C1, "news-02": C2 });
    const before = (await published()).tree;
    const [first, second] = [eventOf(before, "news-01"), eventOf(before, "news-02")];
    expect(first).not.toBe(second);
    const proposed = await run("run-2", widened, widenedInto);
    expect(proposed.revised).toMatchObject({ proposed: { merges: 1, splits: 0 }, revisions: [], questions: [] });

    // Two runs agree, so the later founding report is asked against the earlier one, and nothing merges yet.
    const waiting = await run("run-3", widened, widenedInto);
    expect(waiting.revised).toMatchObject({ revisions: [], questions: [{
      kind: "proposal", event_id: first, other_event_id: second, report: { story_id: "news-02" },
      members: [{ story_id: "news-01" }],
    }] });

    const merged = await run("run-4", widened, widenedInto, undefined, [[second, first]]);
    const { tree, eventRows } = await published();
    expect(tree.events.has(first)).toBe(false);
    expect([...tree.events.get(second)!.cluster_ids].sort()).toEqual([C1, C2]);
    expect(await resolve([first])).toEqual({ [first]: second });
    expect(eventRows.find(row => row.event_id === second)!.count).toBe(4);
    expect(merged.revised!.revisions).toMatchObject([{
      kind: "merge", event_id: second, other_event_id: first, cluster_ids: [C1],
      report: { story_id: "news-01" }, members: [{ story_id: "news-02" }],
    }]);
  }, 120_000);

  test("two editions of one recurring series never merge, however near their later reports", async () => {
    const editions = [
      report("news-01", "Zorvex Labs shares close at 100", 0, 1),
      { ...report("news-02", "Zorvex Labs shares close at 200", 35, 2), date: "2026-12-21", published_at: "2026-12-21T02:00:00Z" },
    ];
    const grown = [...editions,
      report("news-03", "Zorvex Labs widens recall", 5, 3), report("news-04", "Zorvex Labs expands recall", 8, 4)];
    await run("run-1", editions, { "news-01": C1, "news-02": C2 });
    expect((await run("run-2", grown, widenedInto)).revised).toMatchObject({ proposed: { merges: 0, splits: 0 } });
  }, 120_000);

  test("a chain of merges stops at an event that would not merge with the heir itself", async () => {
    const first = [
      report("news-01", "Regulators probe Zorvex Labs recall", 0, 1), report("news-02", "Zorvex Labs halts sales", 35, 2),
      report("news-07", "Zorvex Labs faces inquiry", 70, 3),
    ];
    const grown = [...first,
      ...[1, 2, 1, 2].map((angle, n) => report(`news-0${3 + n}`, `Zorvex Labs recall day ${n}`, angle, 4 + n)),
      report("news-08", "Zorvex Labs sales stop", 5, 8), report("news-09", "Zorvex Labs shops shut", 8, 9),
      ...[0, 1, 2].map(n => report(`news-1${n}`, `Zorvex Labs inquiry day ${n}`, 30, 10 + n)),
    ];
    const into = (stories: Story[]) => Object.fromEntries(stories.map(row => {
      const n = Number(row.story_id.slice(5));
      return [row.story_id, n === 2 || n === 8 || n === 9 ? C2 : n === 7 || n >= 10 ? C3 : C1];
    }));
    await run("run-1", first, into(first));
    const before = (await published()).tree;
    const [left, middle, right] = ["news-01", "news-02", "news-07"].map(id => eventOf(before, id));
    expect(new Set([left, middle, right]).size).toBe(3);
    const proposed = await run("run-2", grown, into(grown));
    expect(proposed.revised).toMatchObject({ proposed: { merges: 2, splits: 0 }, revisions: [] });

    // The middle event is close to both ends, which are far apart from each other.
    const merged = await run("run-3", grown, into(grown), undefined,
      [[left!, middle!], [middle!, right!], [left!, right!]]);
    const { tree } = await published();
    expect(merged.revised!.revisions).toMatchObject([{ kind: "merge", event_id: left, other_event_id: middle }]);
    expect([...tree.events.get(left!)!.cluster_ids].sort()).toEqual([C1, C2]);
    expect([...tree.events.get(right!)!.cluster_ids]).toEqual([C3]);
    expect(await resolve([middle!, right!])).toEqual({ [middle!]: left!, [right!]: right! });
  }, 120_000);

  test("a split waits again when the story clusters that would leave change", async () => {
    // A third story cluster joins the event at the start and drifts only after the second one has.
    const stories = [...founding, ...[1, 3, 2].map((angle, n) => report(`news-0${7 + n}`, `Quake aftermath ${n}`, angle, 5 + n)),
      report("news-10", "Port reopens", 12, 8)];
    const into = { ...placed, "news-07": C1, "news-08": C1, "news-09": C1, "news-10": C9 };
    await run("run-1", stories, into);
    const event = eventOf((await published()).tree, "news-01");
    expect(eventOf((await published()).tree, "news-10")).toBe(event);
    const one = [...stories, report("news-05", "Rate decision due", 80, 9), report("news-06", "Rates held", 85, 10)];
    const oneInto = { ...into, "news-05": C2, "news-06": C2 };
    expect((await run("run-2", one, oneInto)).revised).toMatchObject({ proposed: { splits: 1 }, revisions: [] });

    const two = [...one, report("news-11", "Rates vote due", 80, 11), report("news-12", "Rates vote held", 85, 12)];
    const twoInto = { ...oneInto, "news-11": C9, "news-12": C9 };
    expect((await run("run-3", two, twoInto)).revised).toMatchObject({ proposed: { splits: 1 }, revisions: [] });
    expect(eventOf((await published()).tree, "news-04")).toBe(event);
    expect((await run("run-4", two, twoInto)).revised!.revisions)
      .toMatchObject([{ kind: "split", event_id: event, cluster_ids: [C2, C9] }]);
  }, 120_000);

  // Joins story clusters whose meaning cosine clears `at`, so each case says how lenient the scorer is.
  const scorerAt = (at: number): JoinScorer =>
    ({ features: ["similarity"], means: [at], scales: [1], weights: [1000], intercept: 0, cut: 0.5 });

  test("the join scorer in force vetoes the split the fixed rule would propose", async () => {
    await run("run-1", founding, placed, scorerAt(0.4));
    const vetoed = await run("run-2", drifted, driftedInto, scorerAt(0.4));
    expect(vetoed.revised).toMatchObject({ proposed: { merges: 0, splits: 0 } });
  }, 120_000);

  test("the join scorer in force vetoes the merge the fixed rule would propose", async () => {
    await run("run-1", founders, { "news-01": C1, "news-02": C2 }, scorerAt(0.99));
    const vetoed = await run("run-2", widened, widenedInto, scorerAt(0.99));
    expect(vetoed.revised).toMatchObject({ proposed: { merges: 0, splits: 0 } });
  }, 120_000);
});

/** A saved topic, as a full fit would leave one. */
const seedTopics = (topics: { id: string; centroid: number[] }[], recipe: EncoderRecipe) =>
  harness.withJob(async clients => {
    const load = await clients.state.load({ allow_empty_start: true });
    const directory = { relative: load.directory, path: join(harness.root, load.directory) };
    await clients.graph.open(load.directory);
    await clients.graph.upsertNodes(topics.map(topic => ({
      id: topic.id, kind: "topic" as const, name: null, state: null, created_at: NOW.toISOString(), last_report_at: null,
      retired_at: null, cold_month: null,
      props: {
        centroid: topic.centroid, assign_threshold: 0.5, first_seen: "2026-12-19", keywords: [], summary: null,
        label_reason: "not_labelled", named_after: [], runs_seen: 1, fitted_on: "2026-12-19",
      },
    })));
    const checkpoint = await clients.graph.checkpoint(7, 24);
    const draft = await readSnapshotDraft(directory);
    await writeSnapshotDraft(directory, { ...draft, encoder: recipe, integrity: "valid", files: [checkpoint.file!] });
    await clients.state.publish(load.directory, load.head);
  });

describe("topics", () => {
  const WIDE: EncoderRecipe = { ...RECIPE, dimensions: 12 };
  const vector = (...held: [number, number][]) => {
    const values = new Array<number>(12).fill(0);
    for (const [at, value] of held) values[at] = value;
    return values;
  };
  // Each event's meaning vector sits on its own axis, so no story cluster joins another; topics read the topic vector.
  const byTitle: Record<string, { meaning: number[]; topic: number[] }> = {};
  const event = (id: string, title: string, at: number, topic: number[], hour: number) => {
    byTitle[title] = { meaning: vector([at, 1]), topic };
    return story(id, title, hour);
  };
  const encodeByTitle = async (texts: readonly string[]) => texts.map(text => {
    const held = Object.entries(byTitle).find(([name]) => text.includes(`${name}.`))![1];
    return text.startsWith("event: ") ? held.meaning : held.topic;
  });
  const runTopics = (runId: string, stories: Story[], tree: TrackTopicsSettings, intruder: IntruderResult[] = []) =>
    runTreeJob(harness, {
      stories, placed: {}, recipe: WIDE, encode: encodeByTitle, settings: tree, revise: runId, topics: { intruder },
    });
  const [T1, T2, T3] = [cluster(11), cluster(12), cluster(13)];

  test("two topics naming one subject merge after two agreeing runs", async () => {
    await seedTopics([
      { id: T1, centroid: vector([0, 1]) }, { id: T2, centroid: vector([0, 1], [1, 1]) },
      { id: T3, centroid: vector([2, 1]) },
    ], WIDE);
    const stories = [
      event("news-01", "Regulators probe Zorvex Labs recall", 4, vector([0, 1], [3, 0.5]), 1),
      event("news-02", "Buyers sue Zorvex Labs", 5, vector([0, 1], [3, -0.5]), 2),
      event("news-03", "Shares of Zorvex Labs slide", 6, vector([0, 1], [1, 1], [3, 0.5]), 3),
      event("news-04", "Workers leave Kestrel Systems", 7, vector([2, 1]), 4),
    ];
    const tree = {
      ...settings, tree: { ...TREE, topic_shared_terms: 1 },
      topics: { ...settings.topics, ctfidf: { bm25_weighting: false, reduce_frequent_words: false } },
    };
    const first = await runTopics("run-1", stories, tree);
    expect(first.revisedTopics).toMatchObject({ proposed: { merges: 1, splits: 0 }, merged: 0 });

    const second = await runTopics("run-2", stories, tree);
    expect(second.revisedTopics).toMatchObject({ merged: 1, created: 0 });
    const grown = (await readPublished(harness, WIDE)).tree;
    expect([...grown.topics.keys()].sort()).toEqual([T1, T3]);
    expect(["news-01", "news-02", "news-03"].map(id => grown.events.get(eventOf(grown, id))!.topic_id))
      .toEqual([T1, T1, T1]);
    expect(await resolve([T2])).toEqual({ [T2]: T1 });
  }, 120_000);

  // Five flood events on one axis and four vote events on another, all in one saved topic.
  const flood = (n: number, title = "Flood report") =>
    event(`news-a${n}`, `${title} ${"abcde"[n]}`, n + 2, vector([0, 1], [10, 0.01 * n]), n + 1);
  const vote = (n: number, title = "Vote count") =>
    event(`news-b${n}`, `${title} ${"abcde"[n]}`, n + 7, vector([1, 1], [11, 0.01 * n]), n + 7);
  const splitSettings = () => ({
    ...settings, tree: TREE,
    topics: { ...settings.topics, hdbscan: { ...settings.topics.hdbscan, min_cluster_size: 3, min_samples: 2 } },
  });
  /** Seeds and runs that one topic, and answers what the judge would say when it keeps missing the odd one out. */
  const missedTopic = async (stories: Story[], tree: TrackTopicsSettings) => {
    await seedTopics([{ id: T1, centroid: vector([0, 1], [1, 1]) }], WIDE);
    await runTopics("run-1", stories, tree);
    const before = (await readPublished(harness, WIDE)).tree;
    const members = stories.map(row => eventOf(before, row.story_id));
    expect(members.map(id => before.events.get(id)!.topic_id)).toEqual(members.map(() => T1));
    const intruder = [{ member_event_ids: members.slice(0, 5), readings: 2, found: 0 },
      { member_event_ids: members.slice(4), readings: 2, found: 1 }];
    return { members, intruder };
  };

  test("a topic whose odd one out is missed splits into the groups HDBSCAN finds", async () => {
    const stories = [0, 1, 2, 3, 4].map(n => flood(n)).concat([0, 1, 2, 3].map(n => vote(n)));
    const tree = splitSettings();
    const { members, intruder } = await missedTopic(stories, tree);

    const first = await runTopics("run-2", stories, tree, intruder);
    expect(first.revisedTopics).toMatchObject({ proposed: { merges: 0, splits: 1 }, created: 0 });
    const second = await runTopics("run-3", stories, tree, intruder);
    expect(second.revisedTopics).toMatchObject({ created: 1 });
    const { tree: after, load } = await readPublished(harness, WIDE);
    const floods = members.slice(0, 5), votes = members.slice(5);
    expect(new Set(floods.map(id => after.events.get(id)!.topic_id))).toEqual(new Set([T1]));
    const split = idOfNewTopic(members[5]!, load.manifest!.base_snapshot_id);
    expect(votes.map(id => after.events.get(id)!.topic_id)).toEqual(votes.map(() => split));
    expect(after.topics.get(T1)!.centroid[0]).toBeGreaterThan(0.99);
  }, 120_000);

  test("a topic whose parts the merge pass would put straight back together is not split", async () => {
    const stories = [0, 1, 2, 3, 4].map(n => flood(n, "Flood closes Zorvex Labs plant"))
      .concat([0, 1, 2, 3].map(n => vote(n, "Vote count at Zorvex Labs")));
    const tree = {
      ...splitSettings(), tree: { ...TREE, topic_shared_terms: 1 },
      topics: { ...splitSettings().topics, ctfidf: { bm25_weighting: false, reduce_frequent_words: false } },
    };
    const { intruder } = await missedTopic(stories, tree);
    const first = await runTopics("run-2", stories, tree, intruder);
    expect(first.revisedTopics).toMatchObject({ proposed: { merges: 0, splits: 0 } });
  }, 120_000);

  test("a topic split waits again when the events that would leave change", async () => {
    const stories = [0, 1, 2, 3, 4].map(n => flood(n)).concat([0, 1, 2, 3].map(n => vote(n)));
    const tree = splitSettings();
    const { intruder } = await missedTopic(stories, tree);
    await runTopics("run-2", stories, tree, intruder);

    const more = [...stories, vote(4)];
    const second = await runTopics("run-3", more, tree, intruder);
    expect(second.revisedTopics).toMatchObject({ proposed: { splits: 1 }, created: 0 });
    const third = await runTopics("run-4", more, tree, intruder);
    expect(third.revisedTopics).toMatchObject({ created: 1 });
  }, 120_000);
});
