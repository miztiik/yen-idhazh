/** Does native search selection preserve the committed readability rule? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { readableShare, searchableTextFor, selectSearchableTexts } from "../src/choose-searchable-text";

describe("searchable digest text", () => {
  test("selects named digest fixture items using the committed assist threshold", () => {
    const day = JSON.parse(readFileSync(new URL("../../../tests/fixtures/contracts/digest-day/two-runs.json", import.meta.url), "utf8"));
    const config = JSON.parse(readFileSync(new URL("../../../config/idhazh.json", import.meta.url), "utf8"));
    const result = selectSearchableTexts(day.items, config.assist);
    expect(result.selected.map(item => item.item_id)).toEqual(["ai-01", "energy-01", "ai-02"]);
    expect(result.skippedItemIds).toEqual([]);
    expect(result.selected[0]!.text).toBe(`${day.items[0].title}. ${day.items[0].summary}`);
    expect(searchableTextFor({ title: "Headline.", summary: "Summary" })).toBe("Headline.. Summary");
  });

  test("uses Unicode 15 letter categories and names rather than Latin script", () => {
    expect(readableShare("A\u00aa\u212a\u02b0")).toBe(0.25);
    expect(readableShare("\u{1df25}")).toBe(1);
    expect(readableShare("\u{11f02}")).toBe(0);
    expect(readableShare("A\u{1c89}")).toBe(1);
    expect(readableShare("A\u0345")).toBe(1);
  });

  test("treats numeric-only text as readable and punctuation-only text as unreadable", () => {
    expect(readableShare("15,400 (2026) - 99.9%")).toBe(1);
    expect(readableShare("\u00bd\u2167\u00b2")).toBe(1);
    expect(readableShare("... !")).toBe(0);
    expect(readableShare("")).toBe(0);
  });

  test("uses the supplied threshold inclusively and preserves input order", () => {
    const items = [
      { item_id: "mixed", title: "A", summary: "\u0411" },
      { item_id: "latin", title: "A", summary: "B" },
      { item_id: "other", title: "\u0411", summary: "\u0411" },
    ];
    expect(selectSearchableTexts(items, { min_readable_letter_share: 0.5 })).toEqual({
      selected: [{ item_id: "mixed", text: "A. \u0411" }, { item_id: "latin", text: "A. B" }],
      skippedItemIds: ["other"],
    });
    expect(selectSearchableTexts(items, { min_readable_letter_share: 0 }).selected).toHaveLength(3);
    expect(selectSearchableTexts(items, { min_readable_letter_share: 0.51 }).selected.map(item => item.item_id)).toEqual(["latin"]);
    expect(() => selectSearchableTexts(items, { min_readable_letter_share: NaN })).toThrow();
  });
});
