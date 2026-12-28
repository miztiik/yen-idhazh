/** Does a served digest day preserve historical reads and every rendered fact? */
import { expect, test } from "bun:test";
import { z } from "zod";
import {
  DigestItemSchema, DigestVisualSchema,
} from "../src/schemas/digest-day.schema";
import {
  COVERAGE_NAMES_MAX, DIGEST_VIEW_VERSION, DigestSectionMembershipSchema,
  DigestViewItemSchema, DigestViewSchema, DigestViewVisualSchema,
} from "../src/schemas/digest-view.schema";

function currentView() {
  return {
    date: "2026-12-01",
    partial: false,
    items_planned: 2,
    items_failed: 0,
    verticals: [{ id: "ai", display_name: "AI", count: 1, desk_count: 1 }],
    sections: [{ id: "ai", count: 1 }],
    leads: [{ item_id: "ai-01", reason: "A useful lead." }],
    items: [
      {
        item_id: "ai-01",
        vertical: "ai",
        title: "Legacy story",
        summary: "Legacy\nstory",
        band: "high",
        source_name: "Example",
        source_id: "example",
        source_url: "https://example.test/legacy",
        introduced_by_run: 1,
      },
      {
        item_id: "article-0123456789abcdef",
        section_id: null,
        tags: ["policy"],
        title: "Current-label story",
        summary: "Current label story.",
        band: "medium",
        source_name: "Example",
        source_id: "example",
        source_url: "https://example.test/current",
        introduced_by_run: 1,
      },
    ],
  };
}

test("the named historical served view remains readable with omitted day facts", async () => {
  const recorded: { version: string; items: Record<string, unknown>[]; leads: Record<string, unknown>[] | null } = await Bun.file(new URL(
    "../../../tests/fixtures/contracts/digest-view/one-day.json",
    import.meta.url,
  )).json();
  const parsed = DigestViewSchema.parse(recorded);

  expect(parsed.version).toBe("2026-09-09");
  expect(parsed as unknown).toEqual({
    earlier_leads: null,
    ...recorded,
    items: recorded.items.map(item => ({ article_kind: null, sentiment: null, stances: null, newsrooms_previous_day: null, story_newsrooms: null, ...item })),
    leads: recorded.leads?.map(lead => ({ reason_kind: null, reason_subject: null, first_led_at: null, ...lead })) ?? null,
  });
  expect(DigestViewSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  expect(parsed.items.length).toBeGreaterThan(0);
  expect(parsed.runs).toHaveLength(1);
  expect(parsed.sections).toBeUndefined();

  const withRetiredKeys = structuredClone(recorded);
  for (const item of withRetiredKeys.items) item.key_points = ["A point the day used to publish."];
  const migrated = DigestViewSchema.parse(withRetiredKeys);
  expect(migrated.items.every(item => !("key_points" in item))).toBe(true);
  expect(DigestViewSchema.parse(migrated)).toEqual(migrated);
  const versionless: Record<string, unknown> = { ...recorded };
  delete versionless.version;
  expect(DigestViewSchema.parse(versionless).version).toBe(DIGEST_VIEW_VERSION);

  const old = DigestViewSchema.parse({ version: "2026-09-01T09:00", items: recorded.items });
  for (const name of ["date", "generated_at", "partial", "items_planned", "items_failed",
    "retention_window_months", "runs", "verticals", "leads"] as const) {
    expect(old[name]).toBeNull();
  }
  expect(old.sections).toBeUndefined();
});

test("the served schema matches the projector and narrows stored item fields", async () => {
  const projector = await Bun.file(new URL(
    "../../../frontend/src/lib/payload/project.ts", import.meta.url,
  )).text();
  function projectorFields(name: string): string[] {
    const body = projector.match(new RegExp(`export const ${name}: readonly string\\[\\] = \\[([\\s\\S]*?)\\];`))?.[1];
    if (body === undefined) throw new Error(`missing projector field list ${name}`);
    return [...body.matchAll(/'([a-z_]+)'/g)].map(match => match[1]!);
  }
  function properties(schema: z.ZodType): Record<string, unknown> {
    return z.toJSONSchema(schema, { io: "output" }).properties as Record<string, unknown>;
  }
  const day = properties(DigestViewSchema);
  const item = properties(DigestViewItemSchema);
  const visual = properties(DigestViewVisualSchema);
  const storedItem = properties(DigestItemSchema);
  const storedVisual = properties(DigestVisualSchema);
  expect(Object.keys(day).sort()).toEqual([...projectorFields("DAY_FIELDS"), "version"].sort());
  expect(Object.keys(item).sort()).toEqual(projectorFields("ITEM_FIELDS").sort());
  expect(Object.keys(visual).sort()).toEqual(projectorFields("VISUAL_FIELDS").sort());
  expect(projector).toContain(`export const VIEW_VERSION = '${DIGEST_VIEW_VERSION}';`);
  expect(projector).toContain(`export const COVERAGE_NAMES_MAX = ${COVERAGE_NAMES_MAX};`);
  const metadata = DigestViewSchema.meta() as {
    version: string; changelog: { version: string; change: string; why: string }[];
  };
  expect(metadata.version).toBe(DIGEST_VIEW_VERSION);
  expect(metadata.changelog[0]!.version).toBe(metadata.version);
  expect(metadata.changelog.every(entry => entry.change && entry.why)).toBe(true);
  for (const key of projectorFields("FORBIDDEN_FIELDS")) {
    expect(key in day || key in item).toBe(false);
  }
  expect("covered_by" in storedItem).toBe(false);
  for (const key of Object.keys(item)) {
    if (key !== "covered_by" && key !== "visual") expect(item[key]).toEqual(storedItem[key]);
  }
  for (const key of Object.keys(visual)) expect(key in storedVisual).toBe(true);
});

test("served view validates legacy and current labels without inventing membership", () => {
  const view = currentView();
  const parsed = DigestViewSchema.parse(view);

  expect(parsed.items[0]!.summary).toBe("Legacy story");
  expect(parsed.items[1]!.section_id).toBeNull();
  expect(parsed.sections).toEqual([{ id: "ai", count: 1 }]);
  expect(parsed.items[0]!.covered_by).toEqual([]);
  expect(parsed.items[0]!.article_kind).toBeNull();

  expect(DigestViewSchema.safeParse({
    ...view,
    sections: [{ id: "ai", count: 2 }],
  }).success).toBe(false);
  expect(DigestViewSchema.safeParse({
    ...view,
    items: [
      { ...view.items[0], section_id: null },
      view.items[1],
    ],
  }).success).toBe(false);
  expect(DigestViewSchema.safeParse({
    ...view,
    items: [
      { ...view.items[0], section_id: null, tags: [], vertical: "ai" },
      view.items[1],
    ],
  }).success).toBe(false);
});

test("served view retains historical visual vocabulary and rejects inconsistent day facts", () => {
  expect(DigestViewVisualSchema.parse({
    state: "rendered",
    kind: "whowhat",
  }).kind).toBe("whowhat");
  expect(DigestViewSchema.safeParse({
    ...currentView(),
    items_failed: 1,
    partial: false,
  }).success).toBe(false);
  expect(DigestViewSchema.safeParse({
    ...currentView(),
    leads: [{ item_id: "ai-99", reason: "Not present." }],
  }).success).toBe(false);
  expect(DigestViewSchema.safeParse({
    ...currentView(),
    items: [
      { ...currentView().items[0], introduced_by_run: 2 },
      { ...currentView().items[1], introduced_by_run: 1 },
    ],
  }).success).toBe(false);
  expect(DigestSectionMembershipSchema.safeParse({ id: "ai", count: 0 }).success).toBe(false);
});

test("served items preserve the Python reader's historical prose and loose group references", () => {
  const view = currentView();
  const first = view.items[0]!;
  const payload = {
    ...view,
    items: [
      {
        ...first,
        summary: "A first claim.\nA second claim. \n\nA third claim.",
        also_ran_earlier: [
          { date: "2026-12-01", item_id: first.item_id, source_name: "Example" },
          { date: "2026-12-01", item_id: first.item_id, source_name: "Example" },
        ],
        same_story_as: "ai-99",
      },
      view.items[1],
    ],
  };
  const item = DigestViewSchema.parse(payload).items[0]!;
  expect(item.summary).toBe("A first claim. A second claim.\n\nA third claim.");
  expect(item.also_ran_earlier).toHaveLength(2);
  expect(item.same_story_as).toBe("ai-99");
  expect(DigestViewSchema.safeParse({
    ...payload, items: [{ ...payload.items[0], unexpected: "later" }, payload.items[1]],
  }).success).toBe(false);
});
