/** Which month-index inconsistencies would put a story or vector in the wrong place? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { SearchIndexSchema } from "../src/schemas/digest-search-index.schema";

const item = { date: "2026-08-21", item_id: "ai-01", title: "Headline", vertical: "ai", vector: 0 };
const index = {
  month: "2026-08", model_id: "encoder", dimensions: 2, dtype: "int8", scale: 0.1,
  entries: [item],
};

describe("month search index", () => {
  test("reads the retained month without changing its payload", () => {
    const retained = JSON.parse(readFileSync(new URL("../../../tests/fixtures/contracts/search-index/one-month.json", import.meta.url), "utf8"));
    expect(SearchIndexSchema.parse(retained)).toEqual(retained);
  });

  test("accepts retained and current entries with dense offsets and explicit nulls", () => {
    const parsed = SearchIndexSchema.parse({
      ...index,
      entries: [
        item,
        { date: item.date, item_id: "ai-02", title: "No vector", vertical: null },
        { date: "2026-08-22", item_id: "ai-01", title: "Later", vector: 2 },
      ],
    });
    expect(parsed.entries[1]).toEqual({
      date: item.date, item_id: "ai-02", title: "No vector", vector: null,
    });
    expect(parsed.entries[2]?.vector).toBe(2);
  });

  test("rejects foreign, duplicate, reordered and misaddressed entries", () => {
    for (const entries of [
      [item, { ...item, date: "2026-09-01" }],
      [item, item],
      [{ ...item, date: "2026-08-22" }, { ...item, item_id: "ai-02", vector: 2 }],
      [{ ...item, vertical: "energy" }],
      [{ ...item, vector: 1 }],
      [item, { ...item, item_id: "ai-02", vector: 4 }],
    ]) {
      expect(SearchIndexSchema.safeParse({ ...index, entries }).success).toBe(false);
    }
  });
});
