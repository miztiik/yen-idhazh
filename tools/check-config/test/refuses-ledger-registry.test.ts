/** Does the config check refuse every ledger registry and page ceiling edit the Python tests refuse? */
import { expect, test } from "bun:test";
import { gzipSync } from "node:zlib";
import { ledgerRegistryCheck } from "../src/checks/check-ledger-registry";
import { longestIndex, monthsAWindowCanTouch, pageCeilingCheck } from "../src/checks/check-page-ceilings";
import { expectRefused, put, refusalOf, type Json } from "./refuse-edited-config";

const family = (registry: Json, name: string): Json => registry.families.find((held: Json) => held.name === name);
const ledger = (registry: Json, name: string): Json =>
  registry.families.flatMap((held: Json) => held.ledgers).find((entry: Json) => entry.name === name);
const patch = (name: string, changes: object) => (registry: Json) => { Object.assign(ledger(registry, name), changes); };
const drop = (from: string, name: string) => (registry: Json) => {
  const held = family(registry, from);
  held.ledgers = held.ledgers.filter((entry: Json) => entry.name !== name);
};
/** Move one ledger into another family's list, leaving its old family without it. */
const move = (name: string, to: string) => (registry: Json) => {
  const entry = ledger(registry, name);
  registry.families = registry.families.filter((held: Json) => held.name !== name);
  family(registry, to).ledgers.push(entry);
};

const registryRefused: [knob: string, edit: (registry: Json) => void][] = [
  ...[null, 0, 1, "true", "false", [], {}].map((value): [string, (registry: Json) => void] =>
    ["publish_to_data_explorer", patch("item-health", { publish_to_data_explorer: value })]),
  ["publish_to_data_explorer", (registry) => { delete ledger(registry, "item-health").publish_to_data_explorer; }],
  ["raw-and-compact", patch("traces", { publish_to_data_explorer: true })],
  ["no entry for item-health", (registry) => {
    registry.families = registry.families.filter((held: Json) => held.name !== "item-health");
  }],
  ["pair-verdicts", drop("content-similarity-judge", "pair-verdicts")],
  ["threshold-history", drop("content-similarity-judge", "threshold-history")],
  ["seen", (registry) => { family(registry, "seen").ledgers.push({ ...ledger(registry, "seen") }); }],
  ["a-ledger-nobody-declared", (registry) => {
    family(registry, "seen").ledgers.push({ ...ledger(registry, "seen"), name: "a-ledger-nobody-declared" });
  }],
  ["content-similarity-judge", (registry) => {
    const judge = family(registry, "content-similarity-judge");
    registry.families.push({ ...judge, ledgers: judge.ledgers.splice(1) });
  }],
  ["seen", (registry) => { family(registry, "feed-health").ledgers.push({ ...ledger(registry, "seen") }); }],
  ["traces", move("traces", "content-similarity-judge")],
  ["prefix", patch("pair-verdicts", { prefix: [] })],
  ["day-metrics", (registry) => {
    move("day-metrics", "content-similarity-judge")(registry);
    patch("day-metrics", { prefix: ["content-similarity-judge", "day-metrics"] })(registry);
  }],
  ["suffix", patch("traces", { suffix: ".json" })],
  ["suffix", patch("day-metrics", { suffix: null })],
  ["suffix", patch("item-health", { suffix: ".json" })],
  ["day-metrics", patch("day-metrics", { suffix: ".csv" })],
  ["gardener", patch("gardener", { prefix: ["gardener", "x"] })],
  ["pair-verdicts", patch("pair-verdicts", { prefix: ["content-similarity-judge", "deep"] })],
  ["prefix segment", patch("seen", { prefix: ["..", "elsewhere"] })],
  ["run-shards must stay", patch("run-shards", { publish_to_data_explorer: false })],
];

const ceilingRefused: [knob: string, edit: (app: Json) => void][] = [
  ["/404", (app) => { delete app.page_weight.ceilings_bytes["/404"]; }],
  ["/archive/", (app) => { app.page_weight.ceilings_bytes["/archive/"] = 1; }],
  ["telemetry/", (app) => { app.page_weight.payload_ceilings_bytes["telemetry/"] = 500_000; }],
  ["config/ledgers.json", (app) => { put(app, "page_weight.payload_ceilings_bytes", {
    ...app.page_weight.payload_ceilings_bytes, "config/ledgers.json": 100 }); }],
  ["console/band.json", (app) => { app.page_weight.payload_ceilings_bytes["console/other.json"] = 1; }],
  ["cold_console_load_bytes", (app) => { app.page_weight.cold_console_load_bytes = 1; }],
  ["explorer ledger", (app) => { delete app.page_weight.payload_ceilings_bytes["state/compact/seen/index/"]; }],
  ["explorer ledger", (app) => { app.page_weight.payload_ceilings_bytes["state/compact/traces/index/"] = 500_000; }],
  ["state/compact/seen/index/", (app) => { app.page_weight.payload_ceilings_bytes["state/compact/seen/index/"] = 100; }],
];

test("the committed ledger registry and page ceilings pass", async () => {
  expect(await refusalOf(ledgerRegistryCheck, {})).toBe("");
  expect(await refusalOf(pageCeilingCheck, {})).toBe("");
});

test.each(registryRefused)("config/ledgers.json is refused for %s", async (knob, edit) => {
  await expectRefused(ledgerRegistryCheck, "ledgers.json", edit, knob);
});

test.each(ceilingRefused)("a page ceiling in config/idhazh.json is refused for %s", async (knob, edit) => {
  await expectRefused(pageCeilingCheck, "idhazh.json", edit, knob);
});

test.each([[93, 5], [180, 7], [367, 14]])("a read window of %i days can open %i month shards", (days, months) => {
  expect(monthsAWindowCanTouch(days)).toBe(months);
});

test("the made-up index the ceilings are checked against weighs what a real one of its length does", () => {
  const index = longestIndex("summary-quality-evals", "daily", 62, false, false);
  expect(gzipSync(index, { level: 5 }).length).toBeGreaterThanOrEqual(662);
});
