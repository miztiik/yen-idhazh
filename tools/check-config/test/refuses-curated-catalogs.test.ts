/** Does the config check refuse every curated catalog edit the Python loader and tests refuse? */
import { expect, test } from "bun:test";
import { sourceRegistryCheck } from "../src/checks/check-source-registries";
import { committed, expectRefused, put, refusalOf, type Json } from "./refuse-edited-config";

type Case = [knob: string, file: string, edit: (document: Json) => void];
const set = (path: string, value: unknown) => (document: Json) => { put(document, path, value); };
const sets = (...edits: [string, unknown][]) => (document: Json) => {
  for (const [path, value] of edits) put(document, path, value);
};
const sources = (knob: string, edit: (document: Json) => void): Case => [knob, "sources.json", edit];
const taxonomy = (knob: string, edit: (document: Json) => void): Case => [knob, "taxonomy.json", edit];
const watchlist = (knob: string, edit: (document: Json) => void): Case => [knob, "watchlist.json", edit];

const refused: Case[] = [
  sources("belongs in `retired`", (s) => { s.feeds.push(s.retired.pop()); }),
  sources("without a retired status", sets(["retired.0.status", "active"], ["retired.0.retired_on", null])),
  sources("retired", (s) => { s.feeds.push(...s.retired); delete s.retired; }),
  sources("feed ids must be distinct", (s) => { s.retired[0].id = s.feeds[0].id; }),
  sources("feed ids must be distinct", (s) => { s.salience[0].id = s.retired[0].id; }),
  sources("urls must be distinct", (s) => { s.retired[0].url = s.feeds[0].url; }),
  sources("publisher ids must be distinct", (s) => { s.publishers.push(s.publishers[0]); }),
  sources("must reference a defined publisher", set("feeds.0.publisher_id", "missing-publication")),
  sources("publishers.0", set("publishers.0.status", "retired")),
  sources("newly retired feed", sets(["retired.0.added_on", "2026-09-10"], ["retired.0.retirement_reason", null])),
  sources("only meaningful on a retired feed", set("feeds.0.retirement_reason", "feed retired")),
  sources("lowercase", set("retired.0.retirement_reason", "Feed Retired")),
  sources("retired_on cannot precede added_on", sets(["retired.0.added_on", "2026-12-20"],
    ["retired.0.retired_on", "2026-12-19"], ["retired.0.retirement_reason", "paywall"])),
  sources("tier 9 is not active and registered", set("feeds.0.tier", 9)),
  taxonomy("lens ids must be distinct", (t) => { t.tags.push(t.tags[0]); }),
  taxonomy("source tier ids must be distinct", (t) => { t.source_tiers.push(t.source_tiers.at(-1)); }),
  taxonomy("source_tiers.2.weight", (t) => { delete t.source_tiers[2].weight; }),
  taxonomy("invented_rule", set("source_tiers.2.invented_rule", true)),
  taxonomy("source_tiers.2.weight", set("source_tiers.2.weight", null)),
  taxonomy("tier 3 is not active and registered", (t) => { t.source_tiers.pop(); }),
  taxonomy("default_entity_tier", set("default_entity_tier", 99)),
  ...["sections", "tags", "events", "article_kinds"].map((list) =>
    taxonomy("nonblank definition", set(`${list}.0.definition`, ""))),
  taxonomy("lacks copy", set("stance_axes.0.question", "")),
  taxonomy("keywords", set("tags.0.keywords", ["--"])),
  taxonomy("keywords", set("events.0.keywords", ["a"])),
  taxonomy("carries no keywords", set("tags.0.keywords", [])),
  taxonomy("carries no keywords", set("events.0.keywords", [])),
  taxonomy("leaves the stance gate closed", set("article_kinds.0.opens_stance_gate", false)),
  taxonomy("default_entity_tier", set("default_entity_tier", null)),
  taxonomy("does not name tags[0].weight", (t) => { delete t.tags[0].weight; }),
  taxonomy("does not name sections[0].floor", (t) => { delete t.sections[0].floor; }),
  sources("does not name feeds[0].added_on", (s) => { delete s.feeds[0].added_on; }),
  watchlist("an empty watchlist", set("entities", [])),
  watchlist("has no alias", set("entities.0.aliases", [])),
  watchlist("is a subject", set("entities.0.kind", "subject")),
  watchlist("cik belongs to an organisation", sets(["entities.0.kind", "subject"], ["entities.0.cik", "0000000001"])),
];

test("the committed curated catalogs pass", async () => {
  expect(await refusalOf(sourceRegistryCheck, {})).toBe("");
});

test.each(refused)("a catalog edit is refused: %s in config/%s", async (knob, file, edit) => {
  await expectRefused(sourceRegistryCheck, file, edit, knob);
});

test("the curated watchlist has no limit on its entry count", async () => {
  const entities = Array.from({ length: 61 }, (_, index) => ({
    id: `subject-${index}`, display_name: `Organisation ${index}`, kind: "organisation", aliases: [`Alias ${index}`],
    cik: null, feeds: [], status: "active", retired_on: null,
  }));
  const document = { ...committed("watchlist.json"), entities };
  expect(await refusalOf(sourceRegistryCheck, { "watchlist.json": document })).toBe("");
});
