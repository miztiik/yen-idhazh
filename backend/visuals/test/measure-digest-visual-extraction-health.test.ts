import { expect, test } from "bun:test";
import { measureDigestVisualExtractionHealth } from "../src/measure-digest-visual-extraction-health";

const baseInput = {
  item_id: "wind-123",
  canonical_url: "https://example.test/wind",
  max_per_article: 256,
  min_chart_points: 2,
};

test("empty article text has no extraction-health result", () => {
  expect(measureDigestVisualExtractionHealth({ ...baseInput, text: "" })).toBeNull();
});

test("classification counts distinct values within each unit", () => {
  expect(measureDigestVisualExtractionHealth({
    ...baseInput,
    text: "$15M, $15M and $16M.",
  })).toEqual({
    span_integrity: true,
    elements_found: 3,
    element_class: "chartable",
  });
  expect(measureDigestVisualExtractionHealth({
    ...baseInput,
    text: "The story says 2025.",
  })).toEqual({
    span_integrity: true,
    elements_found: 1,
    element_class: "narrative",
  });
  expect(measureDigestVisualExtractionHealth({
    ...baseInput,
    text: "$15M and $15M.",
  })).toEqual({
    span_integrity: true,
    elements_found: 2,
    element_class: "unclassified",
  });
  expect(measureDigestVisualExtractionHealth({
    ...baseInput,
    text: "$15M and \u00a316M.",
  })).toEqual({
    span_integrity: true,
    elements_found: 2,
    element_class: "unclassified",
  });
});

test("invalid element table data propagates instead of being reported as drift", () => {
  expect(() => measureDigestVisualExtractionHealth({
    ...baseInput,
    item_id: "",
    text: "Revenue reached $15M.",
  })).toThrow("Digest visual elements do not match their source text contract");
});
