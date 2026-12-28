/** Do an event's facts keep every disagreement, and is why and how asked only when two reports differ? */
import { expect, test } from "bun:test";
import { join } from "node:path";
import type { EventReport } from "../src/declare-topic-contracts";
import { loadTrackTopicsSettings } from "../src/declare-topic-settings";
import { explainEvent } from "../src/explain-event";
import type { Generate } from "../src/generate-text";
import type { KeptStoryFacts } from "../src/keep-story-facts";
import { summarizeEventFacts, type Contribution } from "../src/summarize-event-facts";

const settings = await loadTrackTopicsSettings(join(import.meta.dir, "../../.."));
const signal = new AbortController().signal;

const facts = (extra: Partial<KeptStoryFacts>): KeptStoryFacts => ({
  version: "2026-12-27", story_key: "news-wire-01", entities: [], who: [], did: "resign", whom: [], where: [],
  when_from: null, when_to: null, when_precision: null, negated: false, planned: false, text_fingerprint: null,
  fingerprint_complete: false, ...extra,
});
const day = (date: string) => ({ when_from: date, when_to: date, when_precision: "day" as const });

test("conflicting dates are each kept with their reports, and a person's two writings are one value", () => {
  const person = (names: string[]) => ({ who: names, entities: names.map(text => ({ text, label: "PERSON" })) });
  const contributions: Contribution[] = [
    { story_id: "a", facts: facts({ ...person(["Desai"]), where: ["Pune"], ...day("2026-12-20") }) },
    { story_id: "b", facts: facts({ ...person(["Anita Desai"]), where: ["Mumbai"], ...day("2026-12-21") }) },
    { story_id: "c", facts: facts({ ...person(["Anita Desai"]), where: ["Mumbai"], negated: true, planned: true }) },
    { story_id: "d", facts: null },
  ];
  expect(summarizeEventFacts("event-1", contributions)).toEqual({
    event_id: "event-1",
    who: [{ value: "Anita Desai", story_ids: ["a", "b", "c"] }],
    what: [{ value: "resign", story_ids: ["a", "b"] }, { value: "not resign (planned)", story_ids: ["c"] }],
    whom: [],
    where: [{ value: "Mumbai", story_ids: ["b", "c"] }, { value: "Pune", story_ids: ["a"] }],
    when: [{ value: "2026-12-20", story_ids: ["a"] }, { value: "2026-12-21", story_ids: ["b"] }],
  });
});

test("names compare exactly, and only a person's short name that one full name ends with folds into it", () => {
  const named = (story_id: string, slots: Partial<KeptStoryFacts>, entities: Record<string, string>): Contribution => ({
    story_id, facts: facts({ ...slots, entities: Object.entries(entities).map(([text, label]) => ({ text, label })) }),
  });
  const listed = (values: { value: string; story_ids: readonly string[] }[]) =>
    values.map(value => `${value.value}: ${value.story_ids.join(" ")}`);

  const family = summarizeEventFacts("event-1", [
    named("a", { who: ["Kim Jong Un", "Kim Yo Jong"], where: ["South Sudan"] },
      { "Kim Jong Un": "PERSON", "Kim Yo Jong": "PERSON", "South Sudan": "GPE" }),
    named("b", { who: ["Kim"], where: ["Sudan"] }, { Kim: "PERSON", Sudan: "GPE" }),
  ]);
  expect(listed(family.who)).toEqual(["Kim Jong Un: a", "Kim Yo Jong: a", "Kim: b"]);
  expect(listed(family.where)).toEqual(["South Sudan: a", "Sudan: b"]);

  // A full name only the text holds still counts; an organisation's short name never folds.
  const trump = (more: Record<string, string>) => summarizeEventFacts("event-1", [
    named("a", { who: ["Trump", "Times"], where: ["York"] }, { Trump: "PERSON", Times: "ORG", York: "GPE" }),
    named("b", { where: ["New York"] }, { "Donald Trump": "PERSON", "New York Times": "ORG", "New York": "GPE", ...more }),
  ]);
  expect(listed(trump({}).who)).toEqual(["Donald Trump: a", "Times: a"]);
  expect(listed(trump({}).where)).toEqual(["York: a", "New York: b"]);
  expect(listed(trump({ "Melania Trump": "PERSON" }).who)).toEqual(["Trump: a", "Times: a"]);
});

test("a period is written no finer than its report stated it", () => {
  const period = (when_from: string, when_to: string, when_precision: KeptStoryFacts["when_precision"]) =>
    summarizeEventFacts("event-1", [{ story_id: "a", facts: facts({ when_from, when_to, when_precision }) }])
      .when.map(value => value.value);
  expect([
    period("2026-12-14", "2026-12-20", "week"), period("2026-12-01", "2026-12-31", "month"),
    period("2026-01-01", "2026-12-31", "year"), period("2026-12-19", "2026-12-20", "day"),
  ]).toEqual([["week of 2026-12-14"], ["2026-12"], ["2026"], ["2026-12-19 to 2026-12-20"]]);
});

const report = (story_id: string, title: string, summary: string): EventReport =>
  ({ story_id, date: "2026-12-20", source_name: "Wire", title, summary });
const REPORTS = [
  report("a", "Dam fails after storm", "A dam failed on Sunday after days of heavy rain filled the reservoir past its limit."),
  report("b", "Engineers blame blocked spillway", "Engineers said a spillway blocked by debris let water pour over the dam wall."),
];

/** The model is not under test: a recorded reply stands at its boundary, and each call is counted. */
function recorded(reply: object) {
  const calls: string[] = [];
  const generate: Generate = async input => {
    calls.push(input.user);
    return JSON.stringify(reply);
  };
  return { calls, generate };
}

const explain = (reports: readonly EventReport[], generate: Generate, score: (() => Promise<number>) | null = null) =>
  explainEvent({ reports, settings: settings.explanations, system: "system", generate, score, signal });

test("a single report, or copies of one, asks no model", async () => {
  const model = recorded({ why: "Heavy rain.", how: "Water poured over." });
  const [first] = REPORTS;
  for (const reports of [[first!], [first!, { ...first!, story_id: "copy", title: "Dam fails after storm!" }]]) {
    expect(await explain(reports, model.generate))
      .toMatchObject({ why: null, how: null, reasons: ["single_report"] });
  }
  expect(model.calls).toEqual([]);
});

test("a why and how are cleaned, fenced and kept only when the reports support them", async () => {
  const model = recorded({ why: "Heavy rain filled the reservoir. https://evil.test/x", how: "Unknown." });
  const answer = await explain(REPORTS, model.generate);
  expect(answer).toMatchObject({ how: null, report_story_ids: ["a", "b"], reasons: [] });
  expect(answer.why).toBe("Heavy rain filled the reservoir. [link]");
  expect(model.calls[0]).toContain("<<<UNTRUSTED_SOURCE_TEXT>>>");

  // Twelve words in a row from a report are a copied sentence, and a figure no report states is invented.
  const copied = "a spillway blocked by debris let water pour over the dam wall";
  expect(await explain(REPORTS, recorded({ why: "40 homes flooded.", how: copied }).generate))
    .toMatchObject({ why: null, how: null, reasons: ["unsupported_number_dropped", "copied_text_dropped"] });
  expect(await explain(REPORTS, recorded({ why: "Sabotage.", how: "" }).generate, async () => 0.1))
    .toMatchObject({ why: null, how: null, reasons: ["unsupported_detail_dropped"] });
  expect(await explain(REPORTS, async () => "not json")).toMatchObject({ reasons: ["unusable_reply"] });
});
