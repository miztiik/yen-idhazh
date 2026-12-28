import { expect, test } from "bun:test";
import { join } from "node:path";
import { completeLine } from "../src/clean-model-line";
import { createTopicApp } from "../src/create-topic-app";
import {
  HEALTH_PATH, PreviousTopicMapSchema, SUGGEST_TOPIC_NAMES_PATH, TopicMapSchema, TRACK_TOPICS_VERSION,
  type EventReport, type Story, type SuggestTopicNamesRequest, type Topic, type TopicMap,
} from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { digestStoryEvent } from "../src/digest-story-event";
import type { Generate } from "../src/generate-text";
import { distinctKeywords } from "../src/label-story-topic";
import { loadMetricRegistry } from "../src/load-metric-registry";
import { assessTopicQuality, readMeasureTargets } from "../src/measure-topic-quality";
import { renderReportPage } from "../src/report/render-report-page";
import { renderRunSummary } from "../src/report/render-run-summary";
import { chooseReports, describeTopicMap } from "../src/describe-topic-map";
import { stripPublisherName } from "../src/strip-publisher-name";
import { suggestTopicName } from "../src/suggest-topic-names";
import { writeBriefing } from "../src/write-briefing";
import { clipAtWord, findsUnsupportedWords } from "../src/check-generated-text";
import { checkStoredNames } from "../src/check-topic-name";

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
    settings, targets, prompts: { label: "", digest: "", briefing: "", explain: "" }, encoder: null, generate: null,
    generation: null, score: null, writeEvent: () => {},
  });
  const health = await app.fetch(new Request(`http://127.0.0.1${HEALTH_PATH}`));
  expect((await health.json() as { capabilities: object }).capabilities)
    .toEqual({ embedding: false, generation: false, faithfulness: false });
  const refused = await app.fetch(new Request(`http://127.0.0.1${SUGGEST_TOPIC_NAMES_PATH}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(dams),
  }));
  expect(refused.status).toBe(503);
  await app.close();
});

// No cluster is held out, so the namer reads all the evidence these tests check names against.
const naming = { ...settings.labels, audit_share: 0 };
const cluster = (key: string, title: string) => ({ key, stories: [{ title, summary: `${title}.`, source_name: "Wire" }] });
const dams: SuggestTopicNamesRequest = {
  version: TRACK_TOPICS_VERSION, keywords: ["dam", "kerala"], sentences: [{ key: "a", sentence: "A dam failed." }],
  clusters: [
    cluster("a", "Dam failure floods Kerala villages"),
    cluster("b", "Kerala dam failure displaces thousands"),
    cluster("c", "Dam failure inquiry opens in Kerala"),
  ],
  neighbours: [{ name: "Delhi Heatwave", headlines: [{ key: "d", title: "Delhi heatwave breaks records", source_name: "Wire" }] }],
  taken: ["Delhi Heatwave"],
};
const reply = (title: string) => JSON.stringify({ title, summary: "Dams are failing." });
const suggest = (content: string, request = dams, labels = naming, prompts: string[] = []) => suggestTopicName({
  request, settings: labels, system: "system", signal,
  generate: async input => { prompts.push(input.user); return content; },
});

test("a name made of words the stories use is kept, and the namer reads phrases and neighbouring headlines", async () => {
  const prompts: string[] = [];
  expect(await suggest(reply("Kerala Dam Failure."), dams, naming, prompts))
    .toEqual({ title: "Kerala Dam Failure", summary: "Dams are failing.", reason: null, check: "passed" });
  expect(prompts[0]).toContain("Phrases: Dam Failure | Kerala");
  expect(prompts[0]).toContain("Delhi Heatwave: Delhi heatwave breaks records");
});

test("a refused name falls back to the top phrase and says why", async () => {
  const fallback = async (content: string, request = dams) => {
    const { title, reason, check } = await suggest(content, request);
    return [title, reason, check];
  };
  // A proper noun no story mentions, a word only one story cluster uses, and a neighbour's name.
  expect(await fallback(reply("Assam Dam Failure"))).toEqual(["Dam Failure", "unsupported_word", "passed"]);
  expect(await fallback(reply("Kerala Dam Inquiry"))).toEqual(["Dam Failure", "unsupported_word", "passed"]);
  expect(await fallback(reply("Failure of the Dam"), { ...dams, taken: ["Dam Failure"] }))
    .toEqual(["Kerala", "duplicate_name", "passed"]);
  expect(await fallback(reply("Dam <b>Failure</b>"))).toEqual(["Dam Failure", "refused_title", "passed"]);
  expect(await fallback(reply("Villages flooded as Kerala dam fails"))).toEqual(["Dam Failure", "refused_title", "passed"]);
  expect(await fallback("not json")).toEqual(["Dam Failure", "unusable_reply", "passed"]);
});

test("an acronym counts only where stories capitalize it", () => {
  const unsupported = findsUnsupportedWords([["The US hit back."], ["They told us."]], 2);
  expect([unsupported("US"), unsupported("Told")]).toEqual([true, true]);
  expect(findsUnsupportedWords([["The US hit back."], ["US troops hit."]], 2)("US Hits")).toBe(false);
});

test("the namer never reads a held-out story cluster", async () => {
  // At one half, c1, c2 and c5 are read; c3, c4 and c6 are held out under every run.
  const request: SuggestTopicNamesRequest = {
    ...dams,
    sentences: [{ key: "c3", sentence: "Held sentence." }, { key: "c1", sentence: "Read sentence." }],
    clusters: ["Dam opens", "Dam inspected", "Secret spillway", "Secret reservoir"]
      .map((title, index) => cluster(`c${index + 1}`, title)),
    neighbours: [{ name: null, headlines: [
      { key: "c5", title: "Heatwave builds", source_name: "Wire" },
      { key: "c6", title: "Secret drought", source_name: "Wire" },
    ] }],
  };
  const prompts: string[] = [];
  await suggest(reply("Dam"), request, { ...naming, audit_share: 0.5 }, prompts);
  expect(prompts[0]).toContain("Headlines: Dam opens | Dam inspected");
  expect(prompts[0]).toContain("Heatwave builds");
  expect(prompts[0]).toContain("Read sentence.");
  expect(prompts[0]).not.toMatch(/Secret|Held sentence/u);
});

test("the describe step names each topic in turn and records why a name is not the model's", async () => {
  const headlines = [["a", "Dam failure floods Kerala villages", 0], ["b", "Kerala dam failure displaces thousands", 0],
    ["c", "Dam failure inquiry opens in Kerala", 0], ["d", "Delhi heatwave breaks records", 1],
    ["e", "Delhi heatwave shuts schools", 1]] as const;
  const unit = (at: number) => Array.from({ length: 768 }, (_, index) => index === at ? 1 : 0);
  const unnamed = TopicMapSchema.parse({
    ...map,
    stories: headlines.map(([id, title]) => ({ ...map.stories[0]!, story_id: id, title, summary: `${title}.` })),
    story_groups: headlines.map(([id, , topic_id]) => (
      { group_id: id, story_ids: [id], central_story_id: id, topic_id, probability: 1 })),
    topics: [0, 1].map(topic_id => ({ ...map.topics[0]!, topic_id, topic_key: `t-${topic_id}`, label: "dam",
      label_reason: "not_labelled", keywords: [{ term: "dam", score: 1 }], topic_sentences: [],
      story_count: topic_id === 0 ? 3 : 2, central_story_ids: [], centroid: unit(topic_id) })),
    events: [],
  });
  const asked: SuggestTopicNamesRequest[] = [];
  await describeTopicMap({
    map: unnamed, settings, save: async () => {},
    generation: {
      model_id: "m", preset_sha256: "p", files_sha256: "f", label_prompt_sha256: "l", digest_prompt_sha256: "d",
      explain_prompt_sha256: "e",
    },
    suggest: async request => {
      asked.push(request);
      return { version: TRACK_TOPICS_VERSION, ...await suggest(reply("Assam Dam Failure"), request) };
    },
    digest: async () => { throw new Error("no event has two reports"); },
    explain: async () => { throw new Error("no event has two reports"); },
    brief: async () => { throw new Error("no event has a digest"); },
  });
  // The second topic is asked with the first one's name taken, and reads it beside that topic's headlines.
  expect([asked[1]!.taken, asked[1]!.neighbours[0]!.name]).toEqual([["Dam Failure"], "Dam Failure"]);
  expect(unnamed.topics.map(topic => [topic.label, topic.label_reason, topic.label_check])).toEqual([
    ["Dam Failure", "unsupported_word", "passed"], ["Delhi Heatwave", "unsupported_word", "passed"],
  ]);
});

test("of two topics with one name the larger keeps it, and a keyword title is no name", () => {
  const topic = (topic_id: number, story_count: number, label: string, label_reason: Topic["label_reason"] = null): Topic => ({
    ...map.topics[0]!, topic_id, story_count, label, label_reason, keywords: [{ term: "dam", score: 1 }],
  });
  const topics = [topic(0, 2, "Dam Failure"), topic(1, 9, "Failure of Dams"), topic(2, 1, "dam", "unusable_reply")];
  checkStoredNames(topics, new Map(topics.map(row => [row.topic_id, dams.clusters])), naming);
  expect(topics.map(row => row.label_check)).toEqual(["duplicate_name", "passed", "keywords_only"]);
});

test("a map saved before names were checked is still read", () => {
  const saved = PreviousTopicMapSchema.parse({
    version: "2026-12-25", recipe: map.recipe, generation: null, fitted_on: map.fitted_on, refit_due: false,
    topics: map.topics.map(({ label_check: _unchecked, ...row }) => row), story_groups: map.story_groups,
    events: map.events, metrics: map.metrics, sweep: map.sweep,
  });
  expect(saved.topics[0]!.label_check).toBe("not_checked");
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
    explain_prompt_sha256: "e",
  };
  const carried = structuredClone(map);
  carried.generation = generation;
  const asked: string[] = [];
  const describe = (next: typeof generation) => describeTopicMap({
    map: carried, settings, generation: next, save: async () => {},
    suggest: async request => {
      asked.push(request.keywords.join(" "));
      return { version: TRACK_TOPICS_VERSION, title: "Renamed", summary: "s", reason: null, check: "passed" };
    },
    digest: async () => { throw new Error("no event has two reports"); },
    explain: async () => { throw new Error("no event has two reports"); },
    brief: async () => { throw new Error("no event has a digest"); },
  });
  await describe(generation);
  expect([asked.length, carried.topics[0]!.label]).toEqual([0, hostile]);
  await describe({ ...generation, label_prompt_sha256: "new" });
  expect([asked.length, carried.topics[0]!.label, carried.generation!.label_prompt_sha256])
    .toEqual([1, "Renamed", "new"]);
  expect(carried.stages.map(stage => [stage.stage, stage.items]))
    .toEqual([["label", 1], ["digest", 0], ["explain", 0], ["briefing", 0]]);
});

test("each multi-report event is asked why and how once, and a new explain prompt asks again without renaming", async () => {
  const generation = {
    model_id: "m", preset_sha256: "p", files_sha256: "f", label_prompt_sha256: "l", digest_prompt_sha256: "d",
    explain_prompt_sha256: "e",
  };
  const flood = structuredClone(map);
  flood.generation = generation;
  flood.stories = reports.map(report => ({ ...map.stories[0]!, ...report }));
  flood.events = [{ ...flood.events[0]!, story_ids: reports.map(report => report.story_id), digest: {
    headline: "h", summary: "s.", who: [], where: "", when: "", why_how: "", updates: [], conflicts: [],
    report_story_ids: ["a", "b"], faithfulness: null, fallback: false, reasons: [], rejected_summary: null,
  } }];
  const asked: string[][] = [];
  const describe = (next: typeof generation) => describeTopicMap({
    map: flood, settings, generation: next, save: async () => {},
    suggest: async () => { throw new Error("every topic is named"); },
    digest: async () => { throw new Error("the event has a digest"); },
    explain: async request => {
      asked.push(request.reports.map(report => report.story_id));
      return { version: TRACK_TOPICS_VERSION,
        explanation: { why: `Reply ${asked.length}`, how: null, report_story_ids: ["a", "b"], reasons: [] } };
    },
    brief: async () => ({ version: TRACK_TOPICS_VERSION, briefing: { text: "b", faithfulness: null, reasons: [] } }),
  });
  await describe(generation);
  await describe(generation);
  expect([asked, flood.events[0]!.explanation!.why]).toEqual([[["a", "b"]], "Reply 1"]);
  await describe({ ...generation, explain_prompt_sha256: "new" });
  expect([asked.length, flood.events[0]!.explanation!.why, flood.events[0]!.digest!.headline, flood.topics[0]!.label])
    .toEqual([2, "Reply 2", "h", hostile]);
});
