/** Do stored digest days retain historical reads and their cross-item rules? */
import { expect, test } from "bun:test";
import { DIGEST_DAY_VERSION, DigestDaySchema } from "../src/schemas/digest-day.schema";

function currentDay() {
  const firstItem = {
    item_id: "ai-01",
    vertical: "ai",
    title: "First story",
    source_url: "https://example.test/first",
    source_id: "example",
    source_name: "Example",
    summary: "First\nstory",
    band: "high",
    introduced_by_run: 1,
    updated_at: "2026-12-01T10:00:00Z",
    updated_by_run: 2,
    visual: { path: "retired.png", state: "rendered" },
    source_kind: null,
    key_points: ["retired"],
  };
  const secondItem = {
    item_id: "ai-02",
    vertical: "ai",
    title: "Second story",
    source_url: "https://example.test/second",
    source_id: "example",
    source_name: "Example",
    summary: "Second story.",
    band: "medium",
    introduced_by_run: 2,
    also_ran_earlier: [{ date: "2026-11-30", item_id: "ai-03", source_name: "Earlier" }],
  };
  return {
    date: "2026-12-01",
    generated_at: "2026-12-01T11:00:00Z",
    partial: false,
    items_planned: 2,
    items_failed: 0,
    runs: [
      { n: 1, at: "2026-12-01T09:00:00Z", items_added: 1 },
      {
        n: 2, at: "2026-12-01T11:00:00Z", items_added: 1,
        run_id: "2026-12-01-2", completed_at: "2026-12-01T11:00:00Z",
      },
    ],
    verticals: [{ id: "ai", display_name: "AI", count: 2, desk_count: 2 }],
    items: [firstItem, secondItem],
    leads: [{ item_id: "ai-02", reason: "A useful lead." }],
  };
}

test("the named historical day remains readable, including pre-fragment defaults", async () => {
  const recorded: { version: string; items: Record<string, unknown>[]; leads: Record<string, unknown>[] } = await Bun.file(new URL(
    "../../../tests/fixtures/contracts/digest-day/two-runs.json",
    import.meta.url,
  )).json();
  const parsed = DigestDaySchema.parse(recorded);

  expect(parsed.version).toBe("2026-08-21T06:00");
  expect(parsed as unknown).toEqual({
    earlier_leads: [],
    ...recorded,
    items: recorded.items.map(item => ({ article_kind: null, sentiment: null, stances: null, newsrooms_previous_day: null, story_newsrooms: null, ...item })),
    leads: recorded.leads.map(lead => ({ reason_kind: null, reason_subject: null, first_led_at: null, ...lead })),
  });
  expect(DigestDaySchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  expect(parsed.runs.length).toBeGreaterThan(0);
  expect(parsed.runs.every(run => run.run_id === null && run.completed_at === null)).toBe(true);

  const withRetiredKeys = structuredClone(recorded);
  for (const item of withRetiredKeys.items) item.key_points = ["A point the day used to publish."];
  const visual = withRetiredKeys.items.find(item => item.visual != null)!.visual as Record<string, unknown>;
  delete visual.kind;
  visual.path = "retired.png";
  const migrated = DigestDaySchema.parse(withRetiredKeys);
  expect(migrated.items.every(item => !("key_points" in item))).toBe(true);
  expect(migrated.items.find(item => item.visual !== null)!.visual?.kind).toBe("chart");
  expect(visual).toHaveProperty("path");
  expect(DigestDaySchema.parse(migrated)).toEqual(migrated);
});

test("stored day invariants preserve revisions, append order, labels, visuals and old prose", () => {
  const day = currentDay();
  const parsed = DigestDaySchema.parse(day);
  expect(parsed.items[0]!.summary).toBe("First story");
  expect(parsed.items[0]!.visual).toMatchObject({ kind: "chart", state: "rendered", data_path: null });
  expect(parsed.items[0]!.visual && "path" in parsed.items[0]!.visual).toBe(false);
  expect(parsed.items[0]!.source_form).toBe("unknown");
  expect(parsed.items[0]!.updated_by_run).toBe(2);
  expect(parsed.items[0]!.source_kind).toBeUndefined();
  expect("key_points" in parsed.items[0]!).toBe(false);

  expect(DigestDaySchema.safeParse({
    ...day,
    items: [{ ...day.items[0], updated_by_run: null }, day.items[1]],
  }).success).toBe(false);
  expect(DigestDaySchema.safeParse({
    ...day,
    items: [{ ...day.items[0], updated_by_run: 3 }, day.items[1]],
  }).success).toBe(false);
  expect(DigestDaySchema.safeParse({
    ...day,
    items: [day.items[1], day.items[0]],
  }).success).toBe(false);
  expect(DigestDaySchema.safeParse({
    ...day,
    items: [
      { ...day.items[0], section_id: null },
      day.items[1],
    ],
  }).success).toBe(false);
  expect(DigestDaySchema.safeParse({
    ...day,
    items: [
      { ...day.items[0], section_id: null, tags: [], vertical: "ai" },
      day.items[1],
    ],
  }).success).toBe(false);
  const { vertical: legacyVertical, ...currentLabelItem } = day.items[0]!;
  void legacyVertical;
  expect(DigestDaySchema.safeParse({
    ...day,
    verticals: [{ ...day.verticals[0], count: 1, desk_count: 1 }],
    items: [{ ...currentLabelItem, section_id: null, tags: [] }, day.items[1]],
  }).success).toBe(true);
  expect(DigestDaySchema.safeParse({
    ...day,
    items: [
      { ...day.items[0], published_at: null, time_source: "feed" },
      day.items[1],
    ],
  }).success).toBe(false);
  expect(DigestDaySchema.safeParse({
    ...day,
    verticals: [{ ...day.verticals[0], considered: 2 }],
  }).success).toBe(false);
});

test("stored day checks counts, lead targets and one-hop collapse targets", () => {
  const day = currentDay();
  const grouped = {
    ...day,
    items: [
      day.items[0],
      { ...day.items[1], same_story_as: "ai-01", also_covered_by: 1 },
    ],
  };
  expect(DigestDaySchema.safeParse(grouped).success).toBe(true);
  expect(DigestDaySchema.safeParse({
    ...grouped,
    items: [{ ...day.items[0], newsrooms_previous_day: 2 }, grouped.items[1]],
  }).success).toBe(true);
  expect(DigestDaySchema.safeParse({
    ...grouped,
    items: [day.items[0], { ...grouped.items[1], newsrooms_previous_day: 2 }],
  }).success).toBe(false);
  expect(DigestDaySchema.safeParse({
    ...grouped,
    items: [{ ...day.items[0], story_newsrooms: 3 }, grouped.items[1]],
  }).success).toBe(true);
  expect(DigestDaySchema.safeParse({
    ...grouped,
    items: [day.items[0], { ...grouped.items[1], story_newsrooms: 3 }],
  }).success).toBe(false);
  expect(DigestDaySchema.safeParse({
    ...day,
    leads: [{ item_id: "ai-99", reason: "Not present." }],
  }).success).toBe(false);
  const lead = (reason_kind: string, reason_subject: string) =>
    ({ ...day, leads: [{ item_id: "ai-01", reason: "Grid is watched.", reason_kind, reason_subject }] });
  expect(DigestDaySchema.safeParse(lead("watchlist", "Grid")).success).toBe(true);
  expect(DigestDaySchema.safeParse(lead("shared-subject", "Grid")).success).toBe(true);
  expect(DigestDaySchema.safeParse(lead("desk-fallback", "Grid")).success).toBe(false);
  expect(DigestDaySchema.safeParse({
    ...day,
    runs: day.runs.map(run => ({ ...run, items_added: 0 })),
  }).success).toBe(false);
  expect(DigestDaySchema.safeParse({
    ...day,
    verticals: [{ ...day.verticals[0], count: 1 }],
  }).success).toBe(false);
  expect(DigestDaySchema.safeParse({
    ...day,
    items: [
      { ...day.items[0], same_story_as: "ai-02", also_covered_by: 1 },
      { ...day.items[1], same_story_as: "ai-01", also_covered_by: 1 },
    ],
  }).success).toBe(false);
  expect(DigestDaySchema.safeParse({
    ...day,
    items: [
      day.items[0],
      {
        ...day.items[1],
        also_ran_earlier: [{ date: day.date, item_id: "ai-03", source_name: "Same day" }],
      },
    ],
  }).success).toBe(false);
});

test("stored day schema declares its current version and readable changelog", () => {
  const metadata = DigestDaySchema.meta() as {
    version: string; changelog: { version: string; change: string; why: string }[];
  };
  expect(metadata.version).toBe(DIGEST_DAY_VERSION);
  expect(metadata.changelog[0]!.version).toBe(metadata.version);
  expect(metadata.changelog.every(entry => entry.change && entry.why)).toBe(true);
});
