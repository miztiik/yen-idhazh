import { expect, test } from "bun:test";
import { DigestDaySchema } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import { carryLeadHistory } from "../src/carry-lead-history";

const item = (id: string, sameStoryAs: string | null = null) => ({
  item_id: id, section_id: "world", tags: [], title: id, source_url: `https://example.test/${id}`,
  source_id: "daily-wire", source_name: "Daily Wire", summary: "A short summary.", band: "medium",
  introduced_by_run: 1, same_story_as: sameStoryAs, also_covered_by: sameStoryAs === null ? null : 1,
});
const day = (at: string, leads: string[], items = ["world-01", "world-02", "world-03"].map(id => item(id))) =>
  DigestDaySchema.parse({
    date: "2026-12-27", generated_at: at, partial: false, items_planned: items.length,
    runs: [{ n: 1, at, items_added: items.length }], verticals: null, items,
    leads: leads.map(id => ({ item_id: id, reason: "Lead on our world desk." })),
  });
const read = (value: ReturnType<typeof day>) => ({
  leads: value.leads.map(lead => [lead.item_id, lead.first_led_at]),
  earlier: value.earlier_leads.map(lead => lead.item_id),
});

test("a story keeps the time it first led, whichever of its articles leads later", () => {
  const first = carryLeadHistory(day("2026-12-27T09:00:00Z", ["world-01"]), null);
  const regrouped = [item("world-01", "world-02"), item("world-02"), item("world-03")];
  const next = carryLeadHistory(day("2026-12-27T14:00:00Z", ["world-02", "world-03"], regrouped), first);
  expect(read(next)).toEqual({
    leads: [["world-02", "2026-12-27T09:00:00Z"], ["world-03", "2026-12-27T14:00:00Z"]],
    earlier: [],
  });
});

test("a dropped story is listed newest first and leaves the list when it leads again", () => {
  const one = carryLeadHistory(day("2026-12-27T09:00:00Z", ["world-01", "world-02"]), null);
  const two = carryLeadHistory(day("2026-12-27T12:00:00Z", ["world-03", "world-02"]), one);
  const three = carryLeadHistory(day("2026-12-27T15:00:00Z", ["world-03"]), two);
  expect(read(three).earlier).toEqual(["world-02", "world-01"]);

  const four = carryLeadHistory(day("2026-12-27T18:00:00Z", ["world-01"]), three);
  expect(read(four)).toEqual({ leads: [["world-01", "2026-12-27T09:00:00Z"]], earlier: ["world-03", "world-02"] });
});

test("a story that led before times were recorded stays unknown instead of looking new", () => {
  const unrecorded = day("2026-12-27T09:00:00Z", ["world-01"]);
  const next = carryLeadHistory(day("2026-12-27T12:00:00Z", ["world-01", "world-02"]), unrecorded);
  expect(read(next).leads).toEqual([["world-01", null], ["world-02", "2026-12-27T12:00:00Z"]]);
});

test("a lead keeps the claim that put it in the block, now and after it drops out", () => {
  const claim = { reason: "Grid is on our watchlist.", reason_kind: "watchlist", reason_subject: "Grid" } as const;
  const claimed = (at: string, ids: string[]) =>
    DigestDaySchema.parse({ ...day(at, []), leads: ids.map(id => ({ item_id: id, ...claim })) });
  const one = carryLeadHistory(claimed("2026-12-27T09:00:00Z", ["world-01", "world-02"]), null);
  const two = carryLeadHistory(claimed("2026-12-27T12:00:00Z", ["world-02"]), one);
  expect([...two.leads, ...two.earlier_leads]).toEqual([
    { item_id: "world-02", ...claim, first_led_at: "2026-12-27T09:00:00Z" },
    { item_id: "world-01", ...claim, first_led_at: "2026-12-27T09:00:00Z" },
  ]);
});
