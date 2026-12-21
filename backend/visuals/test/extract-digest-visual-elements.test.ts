import { expect, test } from "bun:test";
import { deriveUrlKey } from "@idhazh/common-contracts";
import { extractDigestVisualElements } from "../src/extract-digest-visual-elements";

test("extracts wind readings and dates from exact source spans", () => {
  const text = "Wind output reached 1,200 MW in 2024. It reached 900 MW in 2025.";
  const canonicalUrl = "https://example.test/wind";
  const table = extractDigestVisualElements({
    item_id: "wind-123",
    canonical_url: canonicalUrl,
    text,
    mentions: [],
    label_kinds: {},
    max_per_article: 256,
  });

  expect(table.url_key).toBe(deriveUrlKey(canonicalUrl));
  expect(table.elements.map(element => [element.kind, element.value, element.span_excerpt])).toEqual([
    ["quantity", "1200", "1,200 MW"],
    ["date", "2024", "2024"],
    ["quantity", "900", "900 MW"],
    ["date", "2025", "2025"],
  ]);
  for (const element of table.elements) {
    expect(Array.from(text).slice(element.span_start, element.span_end).join(""))
      .toBe(element.span_excerpt);
  }
});

test("a configured non-quantity mention removes only an overlapping numeric candidate", () => {
  const text = "The 3rd quarter output reached 20 MW.";
  const start = Array.from(text.slice(0, text.indexOf("3rd"))).length;
  const table = extractDigestVisualElements({
    item_id: "wind-123",
    canonical_url: "https://example.test/wind",
    text,
    mentions: [{ label: "ORDINAL", start_char: start, end_char: start + 3 }],
    label_kinds: { ORDINAL: "not_quantity" },
    max_per_article: 256,
  });

  expect(table.elements.map(element => element.span_excerpt)).toEqual(["20 MW"]);
  expect(table.candidates_found).toMatchObject({ quantity: 2 });
});

test("reads compact currency magnitudes with the exact source span", () => {
  const table = extractDigestVisualElements({
    item_id: "wind-123",
    canonical_url: "https://example.test/wind",
    text: "$15M",
    mentions: [],
    label_kinds: {},
    max_per_article: 256,
  });

  expect(table.elements.map(({ value, unit, span_excerpt }) => ({ value, unit, span_excerpt })))
    .toEqual([{ value: "15000000", unit: "$", span_excerpt: "$15M" }]);
});

test("date spans take precedence over overlapping quantities before the ordered article cap", () => {
  const text = "10 MW in 2024. 20 MW in 2025.";
  const table = extractDigestVisualElements({
    item_id: "wind-123",
    canonical_url: "https://example.test/wind",
    text,
    mentions: [],
    label_kinds: {},
    max_per_article: 3,
  });

  expect(table.elements.map(({ kind, span_excerpt }) => [kind, span_excerpt])).toEqual([
    ["quantity", "10 MW"],
    ["date", "2024"],
    ["quantity", "20 MW"],
  ]);
  expect(table.candidates_found).toMatchObject({ quantity: 4, date: 2 });
});
