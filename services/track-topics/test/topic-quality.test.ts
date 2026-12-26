import { afterAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { TopicQualityRowContract } from "@idhazh/common-contracts";
import { TopicMapSchema, TRACK_TOPICS_VERSION, type Story, type TopicMap } from "../src/declare-topic-contracts";
import { loadQualitySettings } from "../src/declare-quality-settings";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import type { StoryEncoder } from "../src/encode-story-texts";
import { persistQualityRow, readQualityHistory } from "../src/file-quality-row";
import { linkStorySets } from "../src/link-story-sets";
import { measureEventChains } from "../src/measure-event-chains";
import { measureRunQuality } from "../src/measure-run-quality";
import { assessTopicQuality } from "../src/measure-topic-quality";
import { parseLabelledPairs } from "../src/read-labelled-pairs";
import { renderLinking } from "../src/report/render-linking-section";
import { scoreLabelledPairs } from "../src/score-labelled-pairs";

const root = join(import.meta.dir, "../../..");
const scratch = `backend/var/track-topics/test-quality-${randomUUID()}`;
afterAll(() => rm(join(root, scratch), { recursive: true, force: true }));

const settings = await loadTrackTopicsSettings(root);

const report = (url: string, day = "2026-10-01", title = url) =>
  ({ day, outlet: "Wire", title, summary: title, url: `https://example.test/${url}` });
const pairFile = (rows: readonly [string, ReturnType<typeof report>, ReturnType<typeof report>][]) =>
  JSON.stringify({ rows: rows.map(([id, a, b]) => ({ id, a, b })) });
const verdictFile = (entries: readonly [string, string][]) =>
  entries.map(([pair_id, verdict]) => JSON.stringify({ pair_id, verdict })).join("\n");

const story = (id: string, date: string, title: string): Story => ({
  story_id: id, date, published_at: null, source_id: "wire", source_name: "Wire", title, summary: title,
  url: "https://example.test/story", same_story_as: null, ran_earlier: [],
});

function mapOf(stories: readonly Story[], events: readonly (readonly string[])[]): TopicMap {
  const map = TopicMapSchema.parse({
    version: TRACK_TOPICS_VERSION, window: { from: "2026-12-12", to: "2026-12-25" }, generated_at: "2026-12-26T00:00:00Z",
    recipe: { encoder_model: "m", encoder_revision: "r", preset_sha256: "a".repeat(64), topic_prefix: "",
      event_prefix: "", settings_version: "2026-12-25" },
    generation: null, fit_reason: null, fitted_on: "2026-12-20", refit_due: false, briefing: null, topics: [],
    story_groups: stories.map(held => ({
      group_id: held.story_id, story_ids: [held.story_id], central_story_id: held.story_id, topic_id: -1, probability: 0,
    })),
    events: events.map((ids, index) => ({
      event_id: `e${index}`, topic_id: -1, group_ids: ids, central_group_id: ids[0], story_ids: ids, source_count: 1,
      first_published_at: null, last_published_at: null, digest: null,
    })),
    stories,
    metrics: { stories: stories.length, story_groups: stories.length, topics: 0, events: events.length,
      multi_report_events: 0, outlier_share: 1, largest_topic_share: 0, keyword_diversity: 0, silhouette: null,
      dbcv: null, coherence_cv: null, near_copy_pairs: 0, related_pairs: 0, skipped_stories: 0, new_story_groups: 0,
      new_unassigned_share: null },
    quality: [], sweep: [], stages: [],
  });
  return { ...map, quality: assessTopicQuality(map, settings.quality.targets) };
}

test("a repeated pair counts once, and unsure or contradicted pairs are left out", () => {
  const { sets, pairs } = parseLabelledPairs(pairFile([
    ["1", report("a"), report("b")], ["2", report("b"), report("a")], ["3", report("c"), report("d")],
    ["4", report("e"), report("f")], ["5", report("f"), report("e")], ["6", report("b"), report("g", "2026-10-02")],
  ]), verdictFile([["1", "same"], ["2", "same"], ["3", "cannot_tell"], ["4", "same"], ["5", "different"], ["6", "different"]]));
  expect(pairs.map(pair => [pair.same, pair.days_apart])).toEqual([[true, 0], [false, 1]]);
  expect(sets.map(set => set.map(held => held.title).sort())).toEqual([["a", "b", "g"]]);
});

test("wrong joins, missed joins, B-Cubed and CEAF-e are scored against the labelled events", () => {
  const pair = (a: string, b: string, same: boolean, days_apart = 0) => ({ a, b, same, days_apart });
  const scores = scoreLabelledPairs({
    pairs: [pair("a", "b", true), pair("c", "d", false, 1), pair("e", "f", true, 1)],
    events: [["a", "b"], ["c", "d"], ["e"], ["f"]],
    similarity: [0.95, 0.92, 0.5],
    nearCopySimilarity: 0.9,
  });
  expect(scores).toMatchObject({
    labelled_reports: 6, labelled_same_pairs: 2, labelled_different_pairs: 1, wrong_join_share: 1,
    missed_join_share: 0.5, next_day_wrong_join_share: 1, next_day_missed_join_share: 1,
    near_copy_precision: 0.5, near_copy_labelled_pairs: 2,
  });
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

describe("replaying story sets", () => {
  // Vectors stand in for the encoder: the linker's rules are what is under test.
  const encoder = {
    encode: async (texts: readonly string[]) => texts.map(text => text.includes("flood") ? [1, 0] : [0, 1]),
  } as unknown as StoryEncoder;

  test("each set links on its own, so no event crosses sets", async () => {
    const linked = await linkStorySets({
      request: {
        version: TRACK_TOPICS_VERSION,
        sets: [
          [story("a", "2026-10-01", "flood one"), story("b", "2026-10-02", "flood two")],
          [story("c", "2026-10-01", "flood three"), story("d", "2026-10-01", "strike")],
        ],
        compare: [["a", "b"], ["c", "d"]],
      },
      settings, encoder, operation: {} as never, signal: new AbortController().signal,
    });
    expect(linked.events).toEqual([["a", "b"], ["c"], ["d"]]);
    expect(linked.similarity).toEqual([1, 0]);
  });

  test("a run's row holds the replay scores, and a replay that cannot read its pairs leaves them empty", async () => {
    await mkdir(join(root, scratch), { recursive: true });
    await writeFile(join(root, scratch, "pairs.json"), pairFile([["1", report("flood-a"), report("flood-b")]]));
    await writeFile(join(root, scratch, "verdicts.jsonl"), verdictFile([["1", "same"]]));
    const quality = await loadQualitySettings(root);
    const measure = (verdicts_file: string) => measureRunQuality({
      root, map: mapOf([story("x", "2026-12-20", "flood")], [["x"]]), settings, date: "2026-12-26", runId: "42",
      quality: { ...quality, labelled_pairs: { pairs_file: `${scratch}/pairs.json`, verdicts_file } },
      linkSets: request => linkStorySets({ request, settings, encoder, operation: {} as never, signal: new AbortController().signal }),
      signal: new AbortController().signal,
    });
    const row = await measure(`${scratch}/verdicts.jsonl`);
    expect(row).toMatchObject({ run_id: "2026-12-26-42", b_cubed_f1: 1, wrong_join_share: null, missed_join_share: 0 });
    expect(renderLinking({ current: row, history: [] })).toContain("Event linking");
    expect((await measure(`${scratch}/absent.jsonl`)).b_cubed_f1).toBeNull();
  });
});

test("a filed row reads back as the report's history", async () => {
  const home = join(root, scratch, "ledger");
  await mkdir(join(home, "config"), { recursive: true });
  for (const name of ["ledgers.json", "idhazh.json"]) await copyFile(join(root, "config", name), join(home, "config", name));
  const row = TopicQualityRowContract.schema.parse({
    ...(await measureRunQuality({
      root, map: mapOf([story("x", "2026-12-20", "flood")], [["x"]]), settings, date: "2026-12-20", runId: "7",
      quality: { ...(await loadQualitySettings(root)), labelled_pairs: null },
      linkSets: async () => { throw new Error("not replayed"); },
      signal: new AbortController().signal,
    })),
  });
  const files = await persistQualityRow({
    root: home, outputRoot: join(home, "state"), row, attempt: 1, revision: "0".repeat(40),
  });
  expect(files.map(file => file.path.split("/").slice(0, 2).join("/"))).toEqual(["raw/topic-quality"]);
  expect(await readQualityHistory(home, "2026-12-22", 3)).toEqual([row]);
});
