import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { StoryFacts } from "@idhazh/common-contracts";
import { idOfNewTopic } from "../src/allocate-tree-ids";
import { assignTopicHeirs } from "../src/assign-topic-heirs";
import { countSharedNames } from "../src/count-shared-names";
import { isStoryCopy, type StoryMark } from "../src/find-story-copy";
import { joinStoryCluster, type CandidateEvent, type JoinPolicy } from "../src/join-story-cluster";
import { listStoryNames } from "../src/list-story-names";
import { readStoryFacts } from "../src/read-story-facts";
import { resolveClusterMembership } from "../src/resolve-cluster-membership";

const root = join(import.meta.dir, "../../..");
const policy: JoinPolicy = {
  founder_floor: 0.75, link_similarity: 0.88, anchored_similarity: 0.85, anchored_shared: 2,
};
const degrees = (angle: number) => [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180)];
const event = (recent: number[], names: string[][][] = []): CandidateEvent => ({
  event_id: "e1", founder: degrees(0), sum: degrees(recent[0]!),
  recent: recent.map((angle, index) => ({ vector: degrees(angle), names: names[index] ?? [] })),
});
const joins = (angle: number, candidate: CandidateEvent, names: string[][] = []) =>
  joinStoryCluster({ centroid: degrees(angle), names }, [candidate], policy).joined !== null;

test("a story cluster must pass most recent members and also reach the founder", () => {
  // 42 degrees passes both newest members but falls under the founder floor: a chain cannot drift away.
  expect(joins(42, event([14, 28]))).toBe(false);
  expect(joins(28, event([0, 14]))).toBe(true);
  // One of two recent members is not most of them; two of three are.
  expect(joins(35, event([0, 14]))).toBe(false);
  expect(joins(35, event([0, 14, 28]))).toBe(true);
});

test("the anchored floor joins only with enough shared names", () => {
  const shared = [["trump", "donald"], ["nato"]];
  expect(joins(30.5, event([0], [shared]), shared)).toBe(true);
  expect(joins(30.5, event([0], [shared]), [["trump"]])).toBe(false);
  expect(joins(33, event([0], [shared]), shared)).toBe(false);
});

describe("names", () => {
  const story = (title: string) => ({ title, summary: "", source_id: "wire", source_name: "Wire" });
  const labels = ["PERSON", "ORG", "GPE"];
  const shared = (left: string[][], right: string[][]) => countSharedNames(left, right);

  test("facts name each actor once, and a large country never counts", () => {
    const facts = listStoryNames(story("unused"), { entities: [
      { text: "Donald Trump", label: "PERSON" }, { text: "Trump's", label: "PERSON" },
      { text: "the United States", label: "GPE" }, { text: "China", label: "GPE" }, { text: "Acme", label: "ORG" },
      { text: "Monday", label: "DATE" },
    ] }, labels);
    expect(facts.map(name => name[0])).toEqual(["donald trump", "acme"]);
    expect(shared(facts, listStoryNames(story("x"), { entities: [{ text: "Trump", label: "PERSON" }] }, labels))).toBe(1);
  });

  test("without facts one written name is one name, whatever its tokens", () => {
    for (const [first, second] of [
      ["Donald Trump signs a drug order", "Donald Trump threatens steel tariffs"],
      ["New York passes a budget", "New York subway floods"],
      ["The Bharatiya Janata Party (BJP) wins", "The Bharatiya Janata Party (BJP) protests"],
      ["Robert F. Kennedy Jr. reviews vaccines", "Robert F. Kennedy Jr. bans a food dye"],
    ]) {
      expect(shared(listStoryNames(story(first!), null, labels), listStoryNames(story(second!), null, labels)))
        .toBe(1);
    }
    const anchored = listStoryNames(story("Donald Trump threatens steel tariffs"), null, labels);
    expect(shared(anchored, listStoryNames(story("x"), { entities: [{ text: "Trump", label: "PERSON" }] }, labels)))
      .toBe(1);
  });
});

test("copies count once by text or by a complete fingerprint, never by a partial one", () => {
  const mark = (text_sha: string, signature: number[], complete = true): StoryMark =>
    ({ text_sha, fingerprint: { recipe: "r1", signature }, fingerprint_complete: complete });
  const first = mark("a", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(isStoryCopy(mark("a", [0]), [first], 0.9)).toBe(true);
  expect(isStoryCopy(mark("b", [1, 2, 3, 4, 5, 6, 7, 8, 9, 0]), [first], 0.9)).toBe(true);
  expect(isStoryCopy(mark("b", [1, 2, 3, 4, 5, 6, 7, 8, 0, 0]), [first], 0.9)).toBe(false);
  expect(isStoryCopy(mark("b", [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], false), [first], 0.9)).toBe(false);
});

test("the newest observation holding a key places it, and merged clusters resolve to their survivor", () => {
  const cluster = (cluster_id: string, keys: string[], first_accepted_at = "2026-12-20T00:00:00Z") => ({
    cluster_id, keys: keys.map(canonical_key => ({ canonical_key, first_accepted_at })),
    last_report_at: first_accepted_at, expires_at: "2026-12-30T00:00:00Z",
  });
  const merged = (cluster_id: string, survivor_id: string) => ({
    cluster_id, survivor_id, state: "merged" as const, changed_at: "2026-12-21T00:00:00Z",
    last_report_at: "2026-12-20T00:00:00Z", expires_at: "2026-12-30T00:00:00Z",
  });
  const membership = resolveClusterMembership([
    { day: "2026-12-22", clusters: [cluster("new", ["k1"])], lifecycle: [merged("b", "c")] },
    { day: "2026-12-21", clusters: [cluster("old", ["k1", "k2"])], lifecycle: [merged("a", "b")] },
    { day: "2026-12-20", clusters: [cluster("a", ["k3"], "2026-12-19T00:00:00Z")], lifecycle: [] },
  ]);
  expect(Object.fromEntries(membership.clusterOf)).toEqual({ k1: "new", k2: "old", k3: "c" });
  expect(Object.fromEntries(membership.mergedInto)).toEqual({ a: "c", b: "c" });
  expect(membership.acceptedAt.get("k3")).toBe("2026-12-19T00:00:00.000Z");
});

test("a refitted topic keeps its ID by shared events; a split part and a new topic get new ones", () => {
  const seen = new Map(["a", "b", "c", "d", "e", "f"].map((id, index) => [id, index]));
  const heirs = assignTopicHeirs({
    saved: [{ id: "wide", event_ids: ["a", "b", "c"] }, { id: "small", event_ids: ["d"] },
      { id: "gone", event_ids: ["x"] }],
    groups: [["b", "c", "d"], ["a"], ["e", "f"]], firstSeenOf: id => seen.get(id)!, baseSnapshotId: "base",
  });
  expect(heirs.ids).toEqual(["wide", idOfNewTopic("a", "base"), idOfNewTopic("e", "base")]);
  expect(heirs.merged).toEqual(new Map([["small", "wide"]]));
  expect(heirs.faded).toEqual(["gone"]);
});

test("facts come from artifacts not yet folded in, the newest winning, with broken lines skipped", async () => {
  const directory = join(resolve(root, "backend/var/story-facts-test"), randomUUID());
  const facts = (story_key: string, did: string): StoryFacts => ({
    version: "2026-12-27", story_key, entities: [], who: [], did, whom: [], where: [], when_from: null, when_to: null,
    when_precision: null, negated: false, planned: false, evidence_sentence: `It ${did}.`, text_fingerprint: null,
    fingerprint_complete: false,
  });
  const artifact = (id: number, created_at: string) => ({ id, name: `story-facts-1-1-${id}`, run_id: 1, created_at });
  const files: Record<number, string> = {
    2: `${JSON.stringify(facts("news-01", "say"))}\n`,
    3: `${JSON.stringify(facts("news-01", "buy"))}\nnot json\n`,
  };
  const downloaded: number[] = [];
  try {
    const folded = await readStoryFacts({
      source: {
        list: async () => [artifact(3, "2026-12-22T00:00:00Z"), artifact(2, "2026-12-21T00:00:00Z"),
          artifact(1, "2026-12-20T00:00:00Z"), artifact(4, "2026-12-23T00:00:00Z")],
        download: async ({ id }, target) => {
          downloaded.push(id);
          if (files[id] === undefined) throw new Error("gone");
          await mkdir(target, { recursive: true });
          await Bun.write(join(target, "story-facts.jsonl"), files[id]);
        },
      },
      consumed: [1, 99], directory, since: "2026-12-19T00:00:00Z", signal: new AbortController().signal,
      log: () => {},
    });
    expect(downloaded).toEqual([2, 3, 4]);
    expect(folded.facts.get("news-01")!.did).toBe("buy");
    // A failed download stays unconsumed; an ID GitHub no longer lists is forgotten.
    expect(folded.consumed).toEqual([1, 2, 3]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
