import { expect, test } from "bun:test";
import { join } from "node:path";
import { completeLine } from "../src/clean-model-line";
import { createTopicApp } from "../src/create-topic-app";
import {
  HEALTH_PATH, LABEL_TOPIC_PATH, TopicMapSchema, TRACK_TOPICS_VERSION, type EventReport, type Story, type TopicMap,
} from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { digestStoryEvent } from "../src/digest-story-event";
import type { Generate } from "../src/generate-text";
import { distinctKeywords, labelStoryTopic } from "../src/label-story-topic";
import { loadMetricRegistry } from "../src/load-metric-registry";
import { assessTopicQuality, readMeasureTargets } from "../src/measure-topic-quality";
import { renderReportPage } from "../src/report/render-report-page";
import { renderRunSummary } from "../src/report/render-run-summary";
import { chooseReports, describeTopicMap } from "../src/describe-topic-map";
import { stripPublisherName } from "../src/strip-publisher-name";
import { writeBriefing } from "../src/write-briefing";
import { clipAtWord } from "../src/check-generated-text";

const root = join(import.meta.dir, "../../..");
const settings = await loadTrackTopicsSettings(root);
const targets = readMeasureTargets(await loadMetricRegistry(root), settings.quality.targets);
const signal = new AbortController().signal;

const reports: EventReport[] = [
  { story_id: "a", date: "2026-12-20", source_name: "Wire", title: "Dam fails", summary: "A dam failed and 40 homes flooded." },
  { story_id: "b", date: "2026-12-21", source_name: "Daily", title: "Flood after dam break", summary: "Crews moved residents to safety." },
];

// The model is not under test here: a recorded reply stands at its boundary.
const replying = (reply: object): Generate => async () => JSON.stringify(reply);
const recorded = {
  headline: "Dam failure floods homes", summary: "A dam failed and 40 homes flooded.", who: ["Crews"],
  where: "", when: "", why_how: "", updates: [{ report: 2, adds: "Residents were moved to safety." }], conflicts: [],
};

const digest = (generate: Generate, score: Parameters<typeof digestStoryEvent>[0]["score"] = null) =>
  digestStoryEvent({ reports, settings: settings.digests, system: "system", generate, score, signal });

test("a supported reply is kept with its per-report additions", async () => {
  const result = await digest(replying(recorded), async () => 0.9);
  expect(result.fallback).toBe(false);
  expect(result.faithfulness).toBe(0.9);
  expect(result.updates).toEqual([{ report: 2, adds: "Residents were moved to safety." }]);
});

test("an invented number or an unsupported summary falls back to the central report and keeps the draft", async () => {
  const draft = "A dam failed and 90 homes flooded.";
  const invented = await digest(replying({ ...recorded, summary: draft }));
  expect(invented.fallback).toBe(true);
  expect(invented.reasons).toEqual(["unsupported_number"]);
  expect(invented.rejected_summary).toBe(draft);
  const unfaithful = await digest(replying(recorded), async () => 0.1);
  expect(unfaithful.fallback).toBe(true);
  expect(unfaithful.summary).toBe(reports[0]!.summary);
  expect(unfaithful.rejected_summary).toBe(recorded.summary);
});

test("a new figure is refused in any field, and a report's date counts only when written as a date", async () => {
  const result = await digest(replying({
    ...recorded, when: "20 December", where: "3 valleys",
    why_how: "Built in 1987.", who: ["Crews", "Unit 20"],
    conflicts: [{ reports: [1, 2], point: "reports 1 and 2 give 40 and 7 homes" }],
  }));
  expect(result.fallback).toBe(false);
  expect(result.when).toBe("20 December");
  expect([result.where, result.why_how, result.who, result.conflicts]).toEqual(["", "", ["Crews"], []]);
  expect(result.reasons).toEqual(["unsupported_number_dropped"]);
  const headline = await digest(replying({ ...recorded, headline: "Dam kills 12" }));
  expect(headline.reasons).toEqual(["unsupported_number"]);
});

test("report references are ignored only in conflicts, and any way of writing a report's day is allowed", async () => {
  const conflicts = [{ reports: [1, 2], point: "Reports 1, and 2 differ on 40 homes" }];
  const kept = await digest(replying({ ...recorded, when: "December 20-21", why_how: "Seen on 2026-12-21.", conflicts }));
  expect([kept.when, kept.why_how, kept.conflicts.length]).toEqual(["December 20-21", "Seen on 2026-12-21.", 1]);
  const verb = await digest(replying({ ...recorded, headline: "Officials report 90 dead" }));
  expect(verb.reasons).toEqual(["unsupported_number"]);
});

test("a reply the schema cut ends at its last whole sentence or word", () => {
  const cut = (value: string) => completeLine(value, value.length);
  expect(cut("A dam failed. Crews moved people to saf")).toBe("A dam failed. Crews moved people to...");
  expect(cut("Homes flooded across the valley. Then th")).toBe("Homes flooded across the valley.");
  expect(completeLine("A short line.", 40)).toBe("A short line.");
});

test("each sentence is checked against every report it merged, and Rs. does not end one", async () => {
  const claims: string[] = [];
  const sources: string[] = [];
  await digest(
    replying({ ...recorded, summary: "The U.S. dam failed. Damage was Rs. 40 crore.", updates: [] }),
    async (source, claim) => { sources.push(source); claims.push(claim); return 0.9; },
  );
  expect(claims).toEqual(["The U.S. dam failed.", "Damage was Rs 40 crore."]);
  expect(sources[0]).toContain("Dam fails");
  expect(sources[0]).toContain("Flood after dam break");
});

const hostile = "<script>alert(1)</script> [click](https://evil.test) www.evil.test";
const map: TopicMap = TopicMapSchema.parse({
  version: TRACK_TOPICS_VERSION, window: { from: "2026-12-09", to: "2026-12-22" }, generated_at: "2026-12-23T00:00:00Z",
  recipe: { encoder_model: "m", encoder_revision: "r", preset_sha256: "s", topic_prefix: "", event_prefix: "",
    settings_version: "2026-12-23" },
  generation: null, fit_reason: "first_run", fitted_on: "2026-12-22", refit_due: false, briefing: null,
  topics: [{ topic_id: 0, topic_key: "t-1", first_seen: "2026-12-22", label: hostile, summary: null, label_reason: null,
    label_faithfulness: null, keywords: [{ term: hostile, score: 1 }], topic_sentences: [{ story_id: "a", sentence: hostile }],
    story_count: 1, source_count: 1, central_story_ids: ["a"], centroid: Array.from({ length: 768 }, () => 0),
    assign_threshold: 0.5 }],
  story_groups: [{ group_id: "a", story_ids: ["a"], central_story_id: "a", topic_id: 0, probability: 1 }],
  events: [{ event_id: "e", topic_id: 0, group_ids: ["a"], central_group_id: "a", story_ids: ["a"], source_count: 1,
    first_published_at: null, last_published_at: null, digest: null }],
  stories: [{ story_id: "a", date: "2026-12-20", published_at: null, source_id: "w", source_name: "W", title: hostile,
    summary: "s", url: "javascript:alert(1)", same_story_as: null, ran_earlier: [] }],
  metrics: { stories: 1, story_groups: 1, topics: 1, events: 1, multi_report_events: 0, outlier_share: 0,
    largest_topic_share: 1, keyword_diversity: 1, silhouette: null, dbcv: null, coherence_cv: null,
    near_copy_pairs: 0, related_pairs: 0, skipped_stories: 0, new_story_groups: 1, new_unassigned_share: null },
  quality: [], sweep: [], stages: [],
});

const unmeasured = { registry: null, current: null, history: [] };
const page = (shown: TopicMap) => renderReportPage(shown, { machine: null, digestFloor: 0.5, quality: unmeasured });

test("story text never becomes markup, a script link or a run-summary link", () => {
  const html = page(map);
  expect(html).not.toContain("<script>");
  expect(html).not.toContain("javascript:");
  expect(renderRunSummary(map, null, unmeasured)).not.toContain("](https://evil.test)");
  expect(renderRunSummary(map, null, unmeasured)).not.toContain("www.evil");
});

test("a multi-report event with no topic still shows, as story clusters", () => {
  const loose = TopicMapSchema.parse({
    ...map,
    stories: [...map.stories, { ...map.stories[0]!, story_id: "b", title: "Second report" }],
    story_groups: [...map.story_groups, { group_id: "b", story_ids: ["b"], central_story_id: "b", topic_id: -1, probability: 0 }],
    events: [{ ...map.events[0]!, topic_id: -1, group_ids: ["a", "b"], story_ids: ["a", "b"], source_count: 2, digest: {
      headline: "Loose headline", summary: "s.", who: [], where: "", when: "", why_how: "", updates: [],
      conflicts: [{ reports: [1, 2], point: "Report 1 says eight days." }], report_story_ids: ["a", "b"],
      faithfulness: 1, fallback: false, reasons: [], rejected_summary: null,
    } }],
  });
  const html = page(loose);
  expect(html).toContain("Loose headline");
  expect(html).toContain("Second report");
  expect(html).toContain("1 = W, 2 = W");
  expect(renderRunSummary(loose, null, unmeasured)).toContain("2 reports, 2 sources");
});

test("a briefing keeps only text its events support", async () => {
  const request = {
    version: TRACK_TOPICS_VERSION, window: { from: "2026-12-09", to: "2026-12-22" },
    events: [{ headline: "Dam fails", summary: "A dam failed and 40 homes flooded." }],
  };
  const brief = (text: string, score: number) => writeBriefing({
    request, settings: settings.briefing, system: "system", signal,
    generate: replying({ briefing: text }), score: async () => score,
  });
  expect(await brief("A dam failed on 20 December and 40 homes flooded.", 0.9))
    .toEqual({ text: "A dam failed on 20 December and 40 homes flooded.", faithfulness: 0.9, reasons: [] });
  expect((await brief("A dam failed and 90 homes flooded.", 0.9)).reasons).toEqual(["unsupported_number"]);
  expect(await brief("A dam held.", 0.1)).toEqual({ text: null, faithfulness: 0.1, reasons: ["unfaithful_summary"] });
});

test("a clipped source never ends inside a figure", () => {
  expect(clipAtWord("The fire burned 500,000 acres", 21)).toBe("The fire burned");
  expect(clipAtWord("The fire burned 500,000 acres", 23)).toBe("The fire burned 500,000");
});

test("an event's digest reads the central report, the newest, and a spread of the timeline between", () => {
  const story = (id: string, hour: number, source: string): Story => ({
    story_id: id, date: "2026-12-20", published_at: `2026-12-20T${String(hour).padStart(2, "0")}:00:00.000Z`,
    source_id: source, source_name: source, title: id, summary: id, url: "https://example.test/story",
    same_story_as: null, ran_earlier: [],
  });
  const stories = new Map([
    story("central", 1, "a"), story("early", 2, "b"), story("middle", 3, "c"),
    story("late", 4, "d"), story("repeat", 5, "c"), story("newest", 6, "a"),
  ].map(row => [row.story_id, row]));
  const event = { ...map.events[0]!, story_ids: [...stories.keys()] };
  expect(chooseReports(event, stories, 4).map(row => row.story_id)).toEqual(["central", "middle", "late", "newest"]);
  expect(chooseReports(event, stories, 10).map(row => row.story_id)).toHaveLength(6);
});

test("a keyword that only repeats a higher-ranked one is dropped, and a story stops naming its own publisher", () => {
  const ranked = ["chief justice surya", "justice surya", "chief justice", "justice surya kant", "renewables",
    "renewable energy", "cyber attacks", "cyberattack"];
  expect(distinctKeywords(ranked.map(term => ({ term }))).map(keyword => keyword.term))
    .toEqual(["chief justice surya", "justice surya kant", "renewables", "renewable energy", "cyber attacks"]);
  expect(stripPublisherName("A Daily investigation: dailies report Daily's claim.", "Daily - World"))
    .toBe("A investigation: dailies report 's claim.");
});

test("the API reports its capabilities and refuses a method whose model it lacks", async () => {
  const app = createTopicApp({
    settings, targets, prompts: { label: "", digest: "", briefing: "" }, encoder: null, generate: null,
    generation: null, score: null, writeEvent: () => {},
  });
  const health = await app.fetch(new Request(`http://127.0.0.1${HEALTH_PATH}`));
  expect((await health.json() as { capabilities: object }).capabilities)
    .toEqual({ embedding: false, generation: false, faithfulness: false });
  const refused = await app.fetch(new Request(`http://127.0.0.1${LABEL_TOPIC_PATH}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ version: TRACK_TOPICS_VERSION, keywords: ["dam"], sentences: ["A dam failed."] }),
  }));
  expect(refused.status).toBe(503);
  await app.close();
});

test("a topic is named from its keywords and topic sentences, and a bad reply says why", async () => {
  const prompts: string[] = [];
  const name = (reply: string) => labelStoryTopic({
    request: { version: TRACK_TOPICS_VERSION, keywords: ["dam", "flood"], sentences: ["A dam failed.", "Homes flooded."] },
    settings: settings.labels, system: "system", signal,
    generate: async input => { prompts.push(input.user); return reply; },
  });
  expect(await name('{"title":"Dam Failures","summary":"Dams are failing."}'))
    .toEqual({ title: "Dam Failures", summary: "Dams are failing.", reason: null });
  expect(prompts[0]).toContain("Topic sentences: A dam failed. | Homes flooded.");
  expect((await name("not json")).reason).toBe("unusable_reply");
  expect(await name('{"title":"A very long name that is really a sentence","summary":"s"}'))
    .toEqual({ title: "dam, flood", summary: null, reason: "refused_title" });
});

test("each measure is judged against its own target, and a missing value is not a pass", async () => {
  const named = map.topics[0]!;
  const quality = assessTopicQuality({
    metrics: { ...map.metrics, outlier_share: 0.23, largest_topic_share: 0.2, silhouette: null },
    topics: [{ ...named, label_faithfulness: 0.8 }, { ...named, label_reason: "unusable_reply" }],
    events: [],
  }, targets);
  const status = Object.fromEntries(quality.map(measure => [measure.id, measure.status]));
  expect(status).toMatchObject({ outlier_share: "good", largest_topic_share: "watch", silhouette: "unmeasured",
    label_faithfulness: "good", label_parse_rate: "watch", digest_pass_rate: "unmeasured" });
});

test("a carried name is kept until the model or a prompt changes, and the new text is recorded", async () => {
  const generation = {
    model_id: "m", preset_sha256: "p", files_sha256: "f", label_prompt_sha256: "l", digest_prompt_sha256: "d",
  };
  const carried = structuredClone(map);
  carried.generation = generation;
  const asked: string[] = [];
  const describe = (next: typeof generation) => describeTopicMap({
    map: carried, settings, generation: next, save: async () => {},
    label: async request => {
      asked.push(request.keywords.join(" "));
      return { version: TRACK_TOPICS_VERSION, title: "Renamed", summary: "s", reason: null };
    },
    digest: async () => { throw new Error("no event has two reports"); },
    brief: async () => { throw new Error("no event has a digest"); },
  });
  await describe(generation);
  expect([asked.length, carried.topics[0]!.label]).toEqual([0, hostile]);
  await describe({ ...generation, label_prompt_sha256: "new" });
  expect([asked.length, carried.topics[0]!.label, carried.generation.label_prompt_sha256])
    .toEqual([1, "Renamed", "new"]);
  expect(carried.stages.map(stage => [stage.stage, stage.items])).toEqual([["label", 1], ["digest", 0], ["briefing", 0]]);
});
