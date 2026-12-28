/** Does the source view count offers honestly and report what the planner saved? */
import { expect, test } from "bun:test";
import type { ItemHealthFailureCode } from "@idhazh/common-contracts";
import { buildSourceHealthView, type CensusItem, type SourceEvidence } from "../src/build-source-health-view";

const settings = {
  reliability_floor: 0.5, reliability_window_days: 30, penalty_enabled: true, min_complete_days: 2,
  dwell_days: 3, alarm_point: 0.5, alarm_min_decisions: 2, auto_retire: false,
};
const seen: SourceEvidence = {
  observed: true, lifecycle: "eligible", strikes: 0, retired_at: null,
  availability_updated_at: "2026-01-03T00:00:00Z", article_pass_rate: null, article_captures: null,
};
function item(date: string, address: number, code: ItemHealthFailureCode | null = null, source_id = "a"): CensusItem {
  return { date, source_id, url_key: String(address).padStart(64, "0"), outcome: code === null ? "ok" : "failed", code };
}
function refusal(date: string, address: number) {
  return { date, source_id: "a", url_key: String(address).padStart(64, "0") };
}
function build(over: Partial<Parameters<typeof buildSourceHealthView>[0]> = {}) {
  return buildSourceHealthView({
    feeds: [{ id: "a", title: "A" }], evidence: new Map([["a", seen]]), items: [], refusals: [], settings,
    today: "2026-01-04", run_id: "2026-01-04-1", generated_at: "2026-01-04T06:00:00Z", ...over,
  });
}

test("offers are distinct addresses on the newest complete days, refused ones counted once", () => {
  const view = build({
    items: [
      item("2026-01-01", 9), item("2026-01-02", 1), item("2026-01-02", 1, "no_text"), item("2026-01-02", 2, "paywalled"),
      item("2026-01-02", 3, "model_timed_out"), item("2026-01-03", 4, "no_text"), item("2026-01-03", 4),
      item("2026-01-04", 5),
    ],
    refusals: [
      refusal("2026-01-01", 6), refusal("2026-01-02", 7), refusal("2026-01-02", 7), refusal("2026-01-02", 8),
      refusal("2026-01-02", 1), refusal("2026-01-04", 9),
    ],
  });
  expect([view.first_date, view.last_date, view.complete_dates]).toEqual(["2026-01-02", "2026-01-03", 2]);
  expect(view.sources[0]).toMatchObject({ opportunities: 6, publications: 2, source_failures: 3 });
  expect(view.sources[0]!.recent_days).toEqual([
    { date: "2026-01-02", opportunities: 5, publications: 1, source_failures: 3 },
    { date: "2026-01-03", opportunities: 1, publications: 1, source_failures: 0 },
  ]);
  expect(view.sources[0]!.days_under_the_mark).toBe(0);
});

test("an unbroken run under the mark gets a date counted from the newest recorded day", () => {
  const view = build({ items: [item("2026-01-02", 1, "paywalled"), item("2026-01-03", 2, "no_text")] });
  expect(view.sources[0]).toMatchObject({ days_under_the_mark: 2, retires_on: "2026-01-04" });
  expect(view.headline_sentence)
    .toBe("1 of 1 sources decided 2 or more addresses and published under 50% of them, over 2 complete day(s).");
});

test("a day without decisions neither counts nor breaks the run, and a day on the mark ends it", () => {
  const wide = { ...settings, min_complete_days: 3 };
  const run = (items: CensusItem[]) => build({ items, settings: wide }).sources[0]!.days_under_the_mark;
  const lost = (date: string) => item(date, 1, "no_text");
  const undecided = item("2026-01-02", 2, "model_timed_out");
  expect(run([lost("2026-01-01"), undecided, lost("2026-01-03")])).toBe(2);
  expect(run([item("2026-01-01", 1), undecided, lost("2026-01-03")])).toBe(1);
  expect(run([lost("2026-01-01"), lost("2026-01-02"), item("2026-01-03", 4), item("2026-01-03", 5, "no_text")])).toBe(0);
});

test("reading, retirement and the ranking factor come from the planner's saved evidence", () => {
  const evidence = new Map<string, SourceEvidence>([
    ["b", { ...seen, lifecycle: "resting", strikes: 5 }],
    ["c", { ...seen, strikes: 2 }],
    ["d", { ...seen, lifecycle: "retired", retired_at: "2026-01-02T10:00:00Z" }],
    ["e", { ...seen, lifecycle: "unknown", strikes: null }],
    ["f", { ...seen, article_pass_rate: 0.2, article_captures: 10 }],
  ]);
  const feeds = ["f", "e", "d", "c", "b", "a"].map(id => ({ id, title: id }));
  const view = build({ feeds, evidence });
  expect(view.sources.map(row => [row.source_id, row.availability])).toEqual([
    ["a", "never_asked"], ["b", "resting"], ["c", "failing"], ["d", "failing"], ["e", "unavailable"], ["f", "answering"],
  ]);
  expect(view.sources[3]).toMatchObject({ retired: true, retired_on: "2026-01-02", retires_on: null });
  expect(view.sources[5]).toMatchObject({ reliability: 0.5, reliability_articles: 10 });
  expect(view.headline_sentence)
    .toBe("1 of 6 feeds are discounted to the 50% floor, which is as far as the ranking takes one.");
  const unpenalised = build({ feeds, evidence, settings: { ...settings, penalty_enabled: false } });
  expect(unpenalised.sources[5]).toMatchObject({ reliability: 1, reliability_articles: 0 });
});
